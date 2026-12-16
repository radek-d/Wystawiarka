import 'server-only';
// Wznowienie zakończonej oferty pod tym samym numerem, gdy produkt wrócił na amazon.pl.
// Kolejność: cena, czas wysyłki i liczba sztuk → potwierdzenie odczytem → komenda ACTIVATE. Oferta nigdy nie rusza ze starymi danymi.
import { randomUUID } from 'node:crypto';
import { allegro, AllegroError } from '@/lib/allegroClient';
import { legacyHandling } from '@/lib/amazonDelivery';
import { logDiagnostic } from '@/lib/diagnosticsServer';
import { recalcOffer } from '@/lib/offerAmazonSync';
import { cost, loadRow, quote } from '@/lib/priceChange';
import { priceAfterReturn, resumeBlocker } from '@/lib/priceRules';
import { pricingSettings, suggestPrice99 } from '@/lib/pricingServer';
import { HttpError, supabaseAdmin, type Session } from '@/lib/supabase';

type Live = {
  publication?: { status?: string } | null;
  sellingMode?: { format?: string; price?: { amount?: string; currency?: string } } | null;
  stock?: { available?: number; unit?: string } | null;
  delivery?: { handlingTime?: string | null } | null;
};
type Row = Awaited<ReturnType<typeof loadRow>>;

export type ResumeData = {
  allegroOfferId: string; title: string; accountName: string; legacy: boolean; fullAccess: boolean;
  price: number; suggested: number | null; purchaseGross: number; costReadAt: string | null;
  handling: string | null; handlingTo: string | null; stock: number;
};
export type ResumeInput = {
  offerId: string; price: number; stock: number; legacyConsent: boolean; acceptBelow: boolean;
  /** Wartości pokazane w oknie: decyzja dotyczy tylko ich. */
  seen: { price: number; purchaseGross: number; handlingTo: string | null };
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const differs = (a: number, b: number) => Math.abs(a - b) >= 0.005;
const path = (r: Row) => `/sale/product-offers/${encodeURIComponent(r.allegro_offer_id)}`;

async function read(r: Row) {
  const { data } = await allegro<Live>(r.allegro_account_id, path(r));
  const m = data.sellingMode;
  if ((m?.format && m.format !== 'BUY_NOW') || !m?.price?.amount || m.price.currency !== 'PLN') throw new HttpError(409, 'To nie jest oferta „Kup teraz” w złotych. Wznów ją w Allegro.');
  return { live: data, status: data.publication?.status ?? null, price: Number(m.price.amount), stock: data.stock?.available ?? 0, handling: data.delivery?.handlingTime ?? null };
}

/** Aktualny stan oferty w Allegro oraz koszt i czas wysyłki z ostatniego odczytu amazon.pl. */
async function current(s: Session, offerId: string) {
  const row = await loadRow(s, offerId);
  const [now, c, { data: x }] = await Promise.all([
    read(row), cost(row), supabaseAdmin().from('offer_amazon').select('delivery_date, price_read_at, error').eq('offer_id', row.id).maybeSingle(),
  ]);
  if (now.status !== 'ENDED') {
    // Np. wznowiona w Allegro albo po przerwanym żądaniu: zapis stanu zamyka alert.
    await supabaseAdmin().from('offers').update({ status: now.status, updated_at: new Date().toISOString() }).eq('id', row.id);
    throw new HttpError(409, now.status === 'ACTIVE' ? 'Ta oferta jest już aktywna w Allegro.' : 'Ta oferta nie jest już zakończona w Allegro. Odśwież stronę.');
  }
  if (!x || x.error || c.gross == null) throw new HttpError(409, 'Brak aktualnego odczytu z amazon.pl. Odśwież ceny i dostawy Amazon.');
  // Bez terminu dostawy z Amazona zostaje czas wysyłki z oferty.
  return { row, now, cost: { ...c, gross: c.gross }, handlingTo: legacyHandling(x) ?? now.handling };
}

export async function resumeDialog(s: Session, offerId: string): Promise<ResumeData> {
  const { row, now, cost: c, handlingTo } = await current(s, offerId);
  if (!row.category_id) throw new HttpError(409, 'Oferta nie ma zapisanej kategorii, więc nie da się policzyć prowizji.');
  const best = await suggestPrice99(row.allegro_account_id, row.category_id, c.gross, await pricingSettings());
  return {
    allegroOfferId: row.allegro_offer_id, title: row.title ?? row.allegro_offer_id, accountName: s.accounts.find((a) => a.id === row.allegro_account_id)?.name ?? '—',
    legacy: !row.draft_id, fullAccess: s.fullAccess, price: now.price, suggested: priceAfterReturn(now.price, best?.priceGross ?? null),
    purchaseGross: c.gross, costReadAt: c.readAt, handling: now.handling, handlingTo, stock: now.stock,
  };
}

/** Zwraca komunikat błędu albo null po wznowieniu potwierdzonym przez Allegro. */
export async function approveResume(s: Session, i: ResumeInput): Promise<string | null> {
  const { row, now, cost: c, handlingTo } = await current(s, i.offerId);
  const q = await quote(row, i.price, c.gross);
  const blocked = resumeBlocker({
    handlingChanged: handlingTo !== i.seen.handlingTo, legacy: !row.draft_id, legacyConsent: i.legacyConsent, fullAccess: s.fullAccess,
    meetsThreshold: q.meetsThreshold, acceptBelow: i.acceptBelow, costStale: c.stale,
    costChanged: differs(c.gross, i.seen.purchaseGross), priceChanged: differs(now.price, i.seen.price),
  });
  if (blocked) return blocked;

  const admin = supabaseAdmin();
  const stamp = () => new Date().toISOString();
  const { data: approval } = await admin.from('approvals').insert({
    subject_type: 'offer_edit', subject_id: row.id, allegro_account_id: row.allegro_account_id, approved_by: s.userId,
    scope: { action: 'resume', allegro_offer_id: row.allegro_offer_id, legacy: !row.draft_id, legacy_consent: i.legacyConsent, accept_below_threshold: i.acceptBelow,
      before: { price: now.price, stock: now.stock, handling_time: now.handling }, after: { price: i.price, stock: i.stock, handling_time: handlingTo }, purchase_gross: c.gross, quote: q },
  }).select('id').single();
  const body = {
    sellingMode: { price: { amount: i.price.toFixed(2), currency: 'PLN' } },
    stock: { available: i.stock, unit: now.live.stock?.unit ?? 'UNIT' },
    ...(handlingTo && handlingTo !== now.handling ? { delivery: { ...now.live.delivery, handlingTime: handlingTo } } : {}),
  };
  // edit_offer z ceną w treści: po niej wyzwalacz w bazie poznaje, że cenę ustawiła Wystawiarka.
  const { data: op } = approval ? await admin.from('allegro_operations').insert({
    approval_id: approval.id, allegro_account_id: row.allegro_account_id, draft_id: row.draft_id, kind: 'edit_offer', status: 'sent', attempts: 1,
    idempotency_key: `resume:${row.allegro_offer_id}:${approval.id}`, allegro_offer_id: row.allegro_offer_id, request: { ...body, publication: { action: 'ACTIVATE' } },
  }).select('id').single() : { data: null };
  if (!op) return 'Nie udało się zapisać decyzji. Nic nie wysłano do Allegro.';
  const finish = async (status: 'confirmed' | 'failed' | 'uncertain', error: string | null) => {
    await admin.from('allegro_operations').update({ status, error, updated_at: stamp() }).eq('id', op.id);
    if (error) await logDiagnostic({ module: 'allegro_resume', code: status.toUpperCase(), message: error, accountId: row.allegro_account_id, draftId: row.draft_id, offerId: row.allegro_offer_id, operationId: op.id });
    return error;
  };

  let sent = false;
  try {
    await allegro(row.allegro_account_id, path(row), { method: 'PATCH', body });
    sent = true;
    let after = now;
    const applied = () => !differs(after.price, i.price) && after.stock === i.stock && after.handling === handlingTo;
    for (let n = 0; n < 5 && !applied(); n++) {
      if (n) await sleep(1000);
      after = await read(row);
    }
    if (!applied()) return await finish('uncertain', 'Allegro nie pokazuje jeszcze nowych danych, więc oferta nie została wznowiona. Spróbuj ponownie za chwilę.');
    // Zapis od razu: cena i czas wysyłki są już w Allegro, nawet gdy samo wznowienie się przeciągnie. Zatwierdzona cena nie jest ceną ustawioną poza Wystawiarką.
    await admin.from('offers').update({ price_gross: i.price, handling_time: handlingTo, handling_read_at: stamp(), price_manual_at: null, price_manual_from: null, updated_at: stamp() }).eq('id', row.id);

    const command = `/sale/offer-publication-commands/${randomUUID()}`;
    await allegro(row.allegro_account_id, command, {
      method: 'PUT', body: { offerCriteria: [{ type: 'CONTAINS_OFFERS', offers: [{ id: row.allegro_offer_id }] }], publication: { action: 'ACTIVATE' } },
    });
    let status = after.status;
    // Allegro aktywuje ofertę zwykle po 10–20 s (pomiar z 16.12.2026).
    for (let n = 0; n < 30 && status !== 'ACTIVE'; n++) {
      await sleep(1000);
      const { data } = await allegro<{ tasks: { result?: string; message?: string }[] }>(row.allegro_account_id, `${command}/tasks`);
      if (data.tasks?.[0]?.result === 'FAIL') return await finish('failed', `Allegro nie wznowiło oferty: ${data.tasks[0].message || 'bez podania przyczyny'}`);
      status = (await read(row)).status;
    }
    if (status !== 'ACTIVE') return await finish('uncertain', 'Allegro przyjęło wznowienie, ale jeszcze go nie potwierdziło. Nie wznawiaj ponownie: alert zniknie sam po najbliższej synchronizacji (do ok. 30 minut).');
    await finish('confirmed', null);
    // Wznowiona oferta wraca do rejestru.
    await admin.from('offers').update({
      status, archived_at: null, archived_by: null, archive_reason: null, archive_snapshot: null, updated_at: stamp(),
    }).eq('id', row.id);
    await recalcOffer(row.id).catch(() => undefined);
    return null;
  } catch (e) {
    const msg = e instanceof HttpError ? e.message : 'Brak odpowiedzi z Allegro';
    const failed = !sent && e instanceof AllegroError && e.status < 500;
    return await finish(failed ? 'failed' : 'uncertain', failed ? msg : `${msg}. Nie wiadomo, czy oferta została wznowiona. Sprawdź ją w Allegro przed ponowieniem.`);
  }
}
