import 'server-only';
// Zatwierdzona zmiana ceny jednej oferty albo potwierdzonej pary (ten sam wariant na obu kontach).
// Kolejność: ponowny odczyt z Allegro → kontrola danych i uprawnień → zapis decyzji → PATCH → potwierdzenie odczytem.
import { allegro, AllegroError, commissionPreview } from '@/lib/allegroClient';
import { logDiagnostic } from '@/lib/diagnosticsServer';
import { recalcOffer } from '@/lib/offerAmazonSync';
import { approvalBlocker, costIsStale, UNAVAILABLE_PRICE } from '@/lib/priceRules';
import { calculate, meetsThreshold, requiredMargin } from '@/lib/pricingCalculator';
import { pricingSettings, suggestPrice99 } from '@/lib/pricingServer';
import { HttpError, supabaseAdmin, type Session } from '@/lib/supabase';

export type PriceQuote = { marginPct: number | null; profitNet: number; commissionGross: number; requiredMarginPct: number; minProfitNet: number; meetsThreshold: boolean };
export type PriceOffer = {
  id: string; allegroOfferId: string; title: string; accountName: string; legacy: boolean;
  currentPrice: number; purchaseGross: number | null; costReadAt: string | null; costStale: boolean; now: PriceQuote | null;
  /** Cenę ustawiono w Allegro poza Wystawiarką; from to cena sprzed zmiany, jeśli ją znamy. */
  manual: { from: number | null } | null;
};
export type PriceDialogData = { offer: PriceOffer; pairs: PriceOffer[]; suggested: number | null; fullAccess: boolean };
export type ApproveInput = { price: number; items: { id: string; currentPrice: number; purchaseGross: number }[]; legacyConsent: boolean; acceptBelow: boolean };
export type ApproveResult = { ok: boolean; error?: string; reload?: boolean; results?: { accountName: string; allegroOfferId: string; ok: boolean; message: string }[] };

type Row = {
  id: string; allegro_account_id: string; allegro_offer_id: string; title: string | null; category_id: string | null; draft_id: string | null;
  product_id: string | null; amazon_url: string | null; status: string | null; price_gross: number | null;
};
const ROW = 'id, allegro_account_id, allegro_offer_id, title, category_id, draft_id, product_id, amazon_url, status, price_gross';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const differs = (a: number, b: number) => Math.abs(a - b) >= 0.005;
const accountName = (s: Session, id: string) => s.accounts.find((a) => a.id === id)?.name ?? '—';
const path = (r: Row) => `/sale/product-offers/${encodeURIComponent(r.allegro_offer_id)}`;

export async function loadRow(s: Session, id: string): Promise<Row> {
  const { data } = await supabaseAdmin().from('offers').select(ROW).eq('id', id).maybeSingle();
  if (!data || !s.accountIds.includes(data.allegro_account_id)) throw new HttpError(404, 'Nie znaleziono oferty');
  return data;
}

async function livePrice(r: Row): Promise<number> {
  const { data } = await allegro<{ sellingMode?: { format?: string; price?: { amount?: string; currency?: string } }; publication?: { status?: string } }>(r.allegro_account_id, path(r));
  if (data.publication?.status === 'ENDED') throw new HttpError(409, `Oferta ${r.allegro_offer_id} jest zakończona w Allegro`);
  const p = data.sellingMode?.price;
  if (data.sellingMode?.format && data.sellingMode.format !== 'BUY_NOW') throw new HttpError(409, `Oferta ${r.allegro_offer_id} nie jest ofertą „Kup teraz”`);
  if (!p?.amount || p.currency !== 'PLN') throw new HttpError(409, `Oferta ${r.allegro_offer_id} nie ma ceny w PLN`);
  return Number(p.amount);
}

/** Koszt zakupu: ostatni odczyt z amazon.pl, a bez niego koszt ze szkicu Wystawiarki. */
export async function cost(r: Row): Promise<{ gross: number | null; readAt: string | null; stale: boolean }> {
  const admin = supabaseAdmin();
  const [{ data: a }, { data: d }] = await Promise.all([
    admin.from('offer_amazon').select('price, price_read_at').eq('offer_id', r.id).maybeSingle(),
    r.draft_id ? admin.from('drafts').select('purchase_gross, purchase_read_at').eq('id', r.draft_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  if (a?.price != null) return { gross: Number(a.price), readAt: a.price_read_at, stale: costIsStale(a.price_read_at) };
  // Koszt ze szkicu bez linku Amazon wpisał człowiek i nie ma skąd go odświeżyć.
  return { gross: d?.purchase_gross != null ? Number(d.purchase_gross) : null, readAt: d?.purchase_read_at ?? null, stale: !!r.amazon_url && costIsStale(d?.purchase_read_at ?? null) };
}

export async function quote(r: Row, price: number, purchaseGross: number): Promise<PriceQuote> {
  if (!r.category_id) throw new HttpError(409, `Oferta ${r.allegro_offer_id} nie ma kategorii — nie da się policzyć marży`);
  const { thresholds, deliveryFeeGross, minProfitNet } = await pricingSettings();
  const commissionGross = await commissionPreview(r.allegro_account_id, r.category_id, price);
  const c = calculate({ saleGross: price, purchaseGross, commissionGross, deliveryFeeGross });
  return { marginPct: c.marginPct, profitNet: c.profitNet, commissionGross, minProfitNet, requiredMarginPct: requiredMargin(price, thresholds), meetsThreshold: meetsThreshold(price, c, thresholds, minProfitNet) };
}

/** Zmiana, której wyniku nie znaliśmy (przerwane żądanie): porównujemy ją z ceną odczytaną teraz z Allegro. */
async function reconcile(r: Row, current: number) {
  const admin = supabaseAdmin();
  const { data: p } = await admin.from('price_proposals').select('id, status, final_price, approval_id, updated_at').eq('offer_id', r.id).in('status', ['sending', 'uncertain']).maybeSingle();
  if (!p) return;
  if (p.status === 'sending' && Date.now() - Date.parse(p.updated_at) < 180_000) throw new HttpError(409, 'Zmiana ceny tej oferty właśnie trwa. Spróbuj za kilka minut.');
  const done = p.final_price != null && !differs(Number(p.final_price), current);
  const now = new Date().toISOString();
  await admin.from('price_proposals').update({ status: done ? 'confirmed' : 'resolved', error: done ? null : 'Allegro nie zapisało tej zmiany', updated_at: now }).eq('id', p.id);
  if (p.approval_id) await admin.from('allegro_operations').update({ status: done ? 'confirmed' : 'failed', updated_at: now }).eq('approval_id', p.approval_id).in('status', ['sent', 'uncertain']);
  await admin.from('offers').update({ price_gross: current, updated_at: now }).eq('id', r.id);
  await recalcOffer(r.id);
}

async function describe(s: Session, r: Row): Promise<PriceOffer> {
  const [currentPrice, c] = await Promise.all([livePrice(r), cost(r)]);
  await reconcile(r, currentPrice);
  const admin = supabaseAdmin();
  // Zmiana w Allegro nowsza niż ostatnia synchronizacja: zapis ceny oznacza ją w bazie jako zmianę spoza Wystawiarki.
  if (r.price_gross != null && differs(Number(r.price_gross), currentPrice)) {
    await admin.from('offers').update({ price_gross: currentPrice, updated_at: new Date().toISOString() }).eq('id', r.id);
    await recalcOffer(r.id);
  }
  const { data: m } = await admin.from('offers').select('price_manual_at, price_manual_from').eq('id', r.id).maybeSingle();
  return {
    id: r.id, allegroOfferId: r.allegro_offer_id, title: r.title ?? r.allegro_offer_id, accountName: accountName(s, r.allegro_account_id), legacy: !r.draft_id,
    currentPrice, purchaseGross: c.gross, costReadAt: c.readAt, costStale: c.stale, now: c.gross != null && r.category_id ? await quote(r, currentPrice, c.gross) : null,
    manual: m?.price_manual_at ? { from: m.price_manual_from != null ? Number(m.price_manual_from) : null } : null,
  };
}

/** Dane do okna akceptacji: aktualna cena z Allegro, koszt, marża, sugerowana cena i potwierdzone oferty tego samego wariantu na drugim koncie. */
export async function priceDialog(s: Session, offerId: string): Promise<PriceDialogData> {
  const row = await loadRow(s, offerId);
  const offer = await describe(s, row);
  if (offer.purchaseGross == null) throw new HttpError(409, 'Brak kosztu zakupu. Dopisz link Amazon i odśwież cenę, żeby policzyć marżę.');
  if (!row.category_id) throw new HttpError(409, 'Oferta nie ma zapisanej kategorii, więc nie da się policzyć prowizji.');
  const { data: others } = row.product_id
    ? await supabaseAdmin().from('offers').select(ROW).eq('product_id', row.product_id).neq('allegro_account_id', row.allegro_account_id)
      .in('allegro_account_id', s.accountIds).in('status', ['ACTIVE', 'INACTIVE']).limit(5)
    : { data: [] };
  const pairs = (await Promise.allSettled((others ?? []).map((o) => describe(s, o as Row)))).flatMap((x) => (x.status === 'fulfilled' && x.value.purchaseGross != null ? [x.value] : []));
  const suggestion = await suggestPrice99(row.allegro_account_id, row.category_id, offer.purchaseGross, await pricingSettings());
  return { offer, pairs, suggested: suggestion?.priceGross ?? null, fullAccess: s.fullAccess };
}

export async function quoteOffers(s: Session, ids: string[], price: number): Promise<Record<string, PriceQuote>> {
  return Object.fromEntries(await Promise.all(ids.map(async (id) => {
    const r = await loadRow(s, id);
    const c = await cost(r);
    if (c.gross == null) throw new HttpError(409, 'Brak kosztu zakupu');
    return [id, await quote(r, price, c.gross)] as const;
  })));
}

export async function approvePrice(s: Session, i: ApproveInput): Promise<ApproveResult> {
  const rows = await Promise.all(i.items.map((x) => loadRow(s, x.id)));
  if (rows.length === 2 && (!rows[0].product_id || rows[0].product_id !== rows[1].product_id || rows[0].allegro_account_id === rows[1].allegro_account_id)) {
    return { ok: false, error: 'Te dwie oferty nie są potwierdzoną parą tego samego produktu.' };
  }
  // Najpierw wszystkie kontrole dla całego zakresu, dopiero potem pierwszy zapis.
  const quotes: PriceQuote[] = [];
  for (const [n, r] of rows.entries()) {
    const [current, c] = await Promise.all([livePrice(r), cost(r)]);
    if (c.gross == null) return { ok: false, error: `Brak kosztu zakupu oferty ${r.allegro_offer_id}` };
    const q = await quote(r, i.price, c.gross);
    const blocked = approvalBlocker({
      legacy: !r.draft_id, legacyConsent: i.legacyConsent, fullAccess: s.fullAccess, meetsThreshold: q.meetsThreshold, acceptBelow: i.acceptBelow,
      // Niedostępnego produktu nie da się odczytać na nowo, więc podniesienie ceny do blokady nie wymaga świeżego kosztu.
      costStale: c.stale && differs(i.price, UNAVAILABLE_PRICE),
      costChanged: differs(c.gross, i.items[n].purchaseGross), priceChanged: differs(current, i.items[n].currentPrice), samePrice: !differs(current, i.price),
    });
    if (blocked) return { ok: false, ...blocked, error: `${accountName(s, r.allegro_account_id)}: ${blocked.error}` };
    quotes.push(q);
  }

  const scope = { new_price: i.price, legacy_consent: i.legacyConsent, accept_below_threshold: i.acceptBelow,
    offers: rows.map((r, n) => ({ allegro_offer_id: r.allegro_offer_id, allegro_account_id: r.allegro_account_id, legacy: !r.draft_id, old_price: i.items[n].currentPrice, purchase_gross: i.items[n].purchaseGross, quote: quotes[n] })) };
  const results = [];
  for (const [n, r] of rows.entries()) {
    const res = await send(s, r, i.price, i.items[n], { ...scope });
    results.push({ accountName: accountName(s, r.allegro_account_id), allegroOfferId: r.allegro_offer_id, ...res });
  }
  const ok = results.every((r) => r.ok);
  return { ok, results, error: ok ? undefined : results.map((r) => `${r.accountName}: ${r.message}`).join(' ') };
}

async function send(s: Session, r: Row, price: number, item: ApproveInput['items'][number], scope: Record<string, unknown>): Promise<{ ok: boolean; message: string }> {
  const admin = supabaseAdmin();
  const now = () => new Date().toISOString();
  // Rezerwacja: otwarta propozycja przechodzi w „sending” albo powstaje nowy wiersz. Unikalny indeks nie wpuści drugiej równoległej zmiany.
  const decision = { status: 'sending', final_price: price, decided_by: s.userId, decided_at: now(), error: null, updated_at: now() };
  let { data: claim } = await admin.from('price_proposals').update(decision).eq('offer_id', r.id).eq('status', 'open').select('id').maybeSingle();
  const hadProposal = !!claim;
  if (!claim) {
    ({ data: claim } = await admin.from('price_proposals').insert({ offer_id: r.id, allegro_account_id: r.allegro_account_id, current_price: item.currentPrice, proposed_price: price, purchase_gross: item.purchaseGross, ...decision }).select('id').maybeSingle());
  }
  if (!claim) return { ok: false, message: 'Zmiana ceny tej oferty już trwa. Nic nie wysłano.' };
  const finish = (status: string, error: string | null = null) => admin.from('price_proposals').update({ status, error, updated_at: now() }).eq('id', claim.id);
  const release = (error: string) => finish(hadProposal ? 'open' : 'resolved', error);

  const { data: approval } = await admin.from('approvals').insert({ subject_type: 'price_change', subject_id: r.id, allegro_account_id: r.allegro_account_id, approved_by: s.userId, scope }).select('id').single();
  const body = { sellingMode: { price: { amount: price.toFixed(2), currency: 'PLN' } } };
  const { data: op } = approval ? await admin.from('allegro_operations').insert({
    approval_id: approval.id, allegro_account_id: r.allegro_account_id, draft_id: r.draft_id, kind: 'change_price', status: 'sent', attempts: 1,
    idempotency_key: `change_price:${r.allegro_offer_id}:${approval.id}`, allegro_offer_id: r.allegro_offer_id, request: body,
  }).select('id').single() : { data: null };
  if (!approval || !op) {
    await release('Nie udało się zapisać decyzji');
    return { ok: false, message: 'Nie udało się zapisać decyzji — nic nie wysłano do Allegro.' };
  }
  await admin.from('price_proposals').update({ approval_id: approval.id }).eq('id', claim.id);
  const setOp = (status: string, error: string | null, response?: unknown) => admin.from('allegro_operations').update({ status, error, response, updated_at: now() }).eq('id', op.id);

  let sent = false;
  try {
    await allegro(r.allegro_account_id, path(r), { method: 'PATCH', body });
    sent = true;
    let after = item.currentPrice;
    for (let n = 0; n < 4; n++) {
      after = await livePrice(r);
      if (!differs(after, price)) break;
      await sleep(1000);
    }
    if (differs(after, price)) {
      await Promise.all([setOp('uncertain', null, { price: after }), finish('uncertain')]);
      return { ok: false, message: 'Allegro przyjęło zmianę, ale jeszcze jej nie pokazuje. Otwórz to okno za chwilę, żeby sprawdzić wynik.' };
    }
    await Promise.all([setOp('confirmed', null, { price: after }), finish('confirmed'), admin.from('offers').update({ price_gross: after, updated_at: now() }).eq('id', r.id)]);
    await recalcOffer(r.id).catch(() => undefined);
    return { ok: true, message: `Allegro potwierdziło cenę ${price.toFixed(2).replace('.', ',')} zł` };
  } catch (e) {
    const msg = e instanceof HttpError ? e.message : 'Brak odpowiedzi z Allegro';
    // Odrzucenie (4xx) to porażka; brak odpowiedzi, błąd serwera lub błąd po wysłaniu — wynik nieznany.
    const failed = !sent && e instanceof AllegroError && e.status < 500;
    await logDiagnostic({ module: 'allegro_price', code: failed ? 'FAILED' : 'UNCERTAIN', message: msg, accountId: r.allegro_account_id, draftId: r.draft_id, offerId: r.allegro_offer_id, operationId: op.id });
    await Promise.all([setOp(failed ? 'failed' : 'uncertain', msg), failed ? release(msg) : finish('uncertain', msg)]);
    return { ok: false, message: failed ? msg : `${msg}. Nie wiadomo, czy Allegro zapisało cenę — otwórz to okno ponownie, żeby sprawdzić.` };
  }
}
