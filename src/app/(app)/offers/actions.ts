'use server';
// Usunięcie oferty z rejestru z właściwą operacją w Allegro, zależnie od jej aktualnego stanu:
// nieaktywna → usunięcie w Allegro, aktywna → zakończenie, zakończona → tylko zdjęcie z rejestru (archiwum).
import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { allegro, AllegroError, commissionPreview } from '@/lib/allegroClient';
import { normalizeSourceUrl } from '@/lib/shopSource';
import { recalcOffer } from '@/lib/offerAmazonSync';
import { editBlocker } from '@/lib/priceRules';
import { calculate, formatPct, meetsThreshold, requiredMargin } from '@/lib/pricingCalculator';
import { pricingSettings } from '@/lib/pricingServer';
import { ConfigError, HttpError, requireSession, supabaseAdmin } from '@/lib/supabase';

export type RemoveResult = { ok: boolean; message?: string; error?: string; status?: string | null };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Akcja, jaką wykona usunięcie dla danego stanu oferty w Allegro. */
function removalAction(status: string | null): 'delete' | 'end' | 'archive' {
  if (status === 'INACTIVE') return 'delete';
  if (status === 'ACTIVE' || status === 'ACTIVATING') return 'end';
  return 'archive';
}

export async function removeOffer(id: string, expectedStatus: string | null, legacyConsent = false): Promise<RemoveResult> {
  try {
    // Usuwanie i kończenie ofert: najpierw weryfikacja sesji i roli, dopiero potem odczyt z bazy.
    const s = await requireSession({ fullAccess: true });
    const offerRowId = z.uuid().parse(id);
    const admin = supabaseAdmin();
    const { data: row } = await admin.from('offers').select('id, allegro_account_id, allegro_offer_id, status, title, draft_id, price_gross').eq('id', offerRowId).maybeSingle();
    if (!row || !s.accountIds.includes(row.allegro_account_id)) return { ok: false, error: 'Nie znaleziono oferty' };
    // Stara oferta spoza Wystawiarki: żadnej zmiany w Allegro bez osobnej, wyraźnej zgody użytkownika.
    if (!row.draft_id && !legacyConsent) return { ok: false, error: 'To stara oferta spoza Wystawiarki — zaznacz zgodę na jej zmianę w Allegro.' };

    // Ponowna walidacja: decyzja dotyczyła stanu widzianego w panelu; jeśli Allegro pokazuje inny, prosimy o ponowne potwierdzenie.
    const path = `/sale/product-offers/${row.allegro_offer_id}`;
    let status: string | null = null;
    try {
      const { data } = await allegro<{ publication?: { status?: string } }>(row.allegro_account_id, path);
      status = data.publication?.status ?? null;
    } catch (e) {
      if (!(e instanceof AllegroError && e.status === 404)) throw e;
      status = 'NOT_FOUND';
    }
    if (status !== 'NOT_FOUND' && status !== expectedStatus) {
      await admin.from('offers').update({ status, updated_at: new Date().toISOString() }).eq('id', row.id);
      revalidatePath('/offers');
      return { ok: false, status, error: `Stan oferty w Allegro zmienił się (${status ?? 'brak'}). Sprawdź i potwierdź ponownie.` };
    }

    const action = status === 'NOT_FOUND' ? 'archive' : removalAction(status);
    const { data: approval, error: apErr } = await admin.from('approvals').insert({
      subject_type: 'offer_remove', subject_id: row.id, allegro_account_id: row.allegro_account_id, approved_by: s.userId,
      scope: { allegro_offer_id: row.allegro_offer_id, status_before: status, action, legacy_offer: !row.draft_id, legacy_consent: legacyConsent },
    }).select('id').single();
    if (apErr || !approval) return { ok: false, error: 'Nie udało się zapisać decyzji — nic nie wysłano do Allegro. Spróbuj ponownie.' };

    if (action !== 'archive') {
      const kind = action === 'delete' ? 'delete_offer' : 'end_offer';
      const { data: op, error: opErr } = await admin.from('allegro_operations').insert({
        approval_id: approval.id, allegro_account_id: row.allegro_account_id, kind, status: 'sent', attempts: 1,
        idempotency_key: `${kind}:${row.allegro_offer_id}:${approval.id}`, allegro_offer_id: row.allegro_offer_id,
      }).select('id').single();
      if (opErr || !op) return { ok: false, error: 'Nie udało się zapisać operacji — nic nie wysłano do Allegro. Spróbuj ponownie.' };
      const setOp = (opStatus: string, error?: string) =>
        admin.from('allegro_operations').update({ status: opStatus, error: error ?? null, updated_at: new Date().toISOString() }).eq('id', op.id);
      // Po wysłaniu zmiany do Allegro błąd odczytu wyniku nie znaczy, że operacja się nie udała.
      let sent = false;
      try {
        if (action === 'delete') {
          try {
            await allegro(row.allegro_account_id, `/sale/offers/${row.allegro_offer_id}`, { method: 'DELETE' });
          } catch (e) {
            // 404: oferty już nie ma (np. ponowienie po utraconej odpowiedzi) — cel osiągnięty.
            if (!(e instanceof AllegroError && e.status === 404)) throw e;
          }
          sent = true;
        } else {
          const cmd = randomUUID();
          await allegro(row.allegro_account_id, `/sale/offer-publication-commands/${cmd}`, {
            method: 'PUT',
            body: { offerCriteria: [{ type: 'CONTAINS_OFFERS', offers: [{ id: row.allegro_offer_id }] }], publication: { action: 'END' } },
          });
          sent = true;
          // Komenda jest asynchroniczna: czekamy krótko na wynik zadania dla tej oferty.
          let result: string | undefined;
          for (let i = 0; i < 6 && (!result || result === 'NEW'); i++) {
            await sleep(1000);
            const { data } = await allegro<{ tasks: { result?: string; message?: string }[] }>(row.allegro_account_id, `/sale/offer-publication-commands/${cmd}/tasks`);
            result = data.tasks?.[0]?.result;
            if (result === 'FAIL') {
              const msg = data.tasks[0].message || 'Allegro nie zakończyło oferty';
              await setOp('failed', msg);
              return { ok: false, error: msg };
            }
          }
          if (result !== 'SUCCESS') {
            await setOp('uncertain');
            return { ok: false, error: 'Allegro jeszcze przetwarza zakończenie oferty. Sprawdź jej stan za chwilę i ponów, jeśli nadal jest aktywna.' };
          }
        }
        await setOp('confirmed');
      } catch (e) {
        const msg = e instanceof HttpError ? e.message : 'Brak odpowiedzi z Allegro';
        // Odrzucenie przed wykonaniem (4xx) to porażka; brak odpowiedzi lub błąd po wysłaniu — wynik nieznany.
        const failed = !sent && !(e instanceof AllegroError && e.status >= 500);
        await setOp(failed ? 'failed' : 'uncertain', msg);
        return { ok: false, error: failed ? msg : `${msg}. Nie wiadomo, czy Allegro wykonało operację — sprawdź ofertę w Allegro przed ponowieniem.` };
      }
    }

    const finalStatus = action === 'delete' || status === 'NOT_FOUND' ? 'DELETED' : action === 'end' ? 'ENDED' : status;
    await admin.from('offers').update({ archived_at: new Date().toISOString(), archived_by: s.userId, archive_reason: action === 'delete' ? 'Usunięta w Allegro' : action === 'end' ? 'Zakończona w Allegro' : 'Zdjęta z rejestru', archive_snapshot: row, status: finalStatus, updated_at: new Date().toISOString() }).eq('id', row.id);
    revalidatePath('/offers');
    revalidatePath('/');
    return {
      ok: true,
      message: action === 'delete' ? `Usunięto ofertę ${row.allegro_offer_id} w Allegro` : action === 'end' ? `Zakończono ofertę ${row.allegro_offer_id} w Allegro` : `Zdjęto ofertę ${row.allegro_offer_id} z rejestru`,
    };
  } catch (e) {
    return { ok: false, error: e instanceof HttpError || e instanceof ConfigError ? e.message : 'Nieoczekiwany błąd' };
  }
}

// ---------- Szybka edycja oferty z rejestru ----------
// Tytuł, cena i liczba sztuk trafiają do Allegro po potwierdzeniu (cenę może zmienić każdy z dostępem do konta, tytuł i liczbę
// sztuk — szefostwo i administrator). Stary asortyment (bez szkicu) wymaga dodatkowo zgody zaznaczonej dla tej jednej oferty.

export type OfferValues = { title: string; price: number; stock: number };
export type EditLoad = { ok: boolean; error?: string; legacy?: boolean; amazonUrl?: string | null; values?: OfferValues; fullAccess?: boolean };
/** Marża dla nowej ceny (do pokazania w oknie przed potwierdzeniem). */
export type PriceMargin = {
  priceGross: number; purchaseGross: number; commissionGross: number; profitNet: number; marginPct: number | null;
  requiredMarginPct: number; minProfitNet: number; meetsThreshold: boolean;
};
/** belowThreshold: cena poniżej progu marży — ponów z acceptBelowThreshold: true po świadomym potwierdzeniu. */
export type EditResult = { ok: boolean; message?: string; error?: string; current?: OfferValues; margin?: PriceMargin; belowThreshold?: boolean };

type AllegroOffer = { name?: string; sellingMode?: { format?: string; price?: { amount?: string; currency?: string } }; stock?: { available?: number; unit?: string } };
function readValues(o: AllegroOffer): OfferValues {
  const m = o.sellingMode;
  if ((m?.format && m.format !== 'BUY_NOW') || (m?.price?.currency && m.price.currency !== 'PLN')) throw new HttpError(409, 'To nie jest oferta „Kup teraz” w złotych — zmień ją w Allegro.');
  return { title: o.name ?? '', price: Number(m?.price?.amount ?? 0), stock: o.stock?.available ?? 0 };
}
const sameValues = (a: OfferValues, b: OfferValues) => a.title === b.title && Math.abs(a.price - b.price) < 0.005 && a.stock === b.stock;

async function editableRow(id: string, allowedAccountIds: string[]) {
  const { data: row } = await supabaseAdmin().from('offers').select('id, allegro_account_id, allegro_offer_id, draft_id, amazon_url, category_id').eq('id', z.uuid().parse(id)).maybeSingle();
  if (!row || !allowedAccountIds.includes(row.allegro_account_id)) throw new HttpError(404, 'Nie znaleziono oferty');
  return row;
}

export async function loadOfferForEdit(id: string): Promise<EditLoad> {
  try {
    const s = await requireSession();
    const row = await editableRow(id, s.accountIds);
    const base = { ok: true, legacy: !row.draft_id, amazonUrl: row.amazon_url, fullAccess: s.fullAccess };
    try {
      const { data } = await allegro<AllegroOffer>(row.allegro_account_id, `/sale/product-offers/${row.allegro_offer_id}`);
      return { ...base, values: readValues(data) };
    } catch (e) {
      // Link Amazon starej oferty da się dopisać także wtedy, gdy Allegro nie zwraca jej danych.
      if (base.legacy) return { ...base, error: e instanceof HttpError || e instanceof ConfigError ? e.message : 'Brak odpowiedzi z Allegro' };
      throw e;
    }
  } catch (e) {
    return { ok: false, error: e instanceof HttpError || e instanceof ConfigError ? e.message : 'Nie udało się wczytać oferty' };
  }
}

const EditInput = z.object({
  amazonUrl: z.string().max(2000).nullable(), // linki Amazon z polskim tytułem w adresie bywają długie
  values: z.object({ title: z.string().trim().min(1).max(75), price: z.number().positive().max(1_000_000), stock: z.number().int().min(0).max(100_000) }).optional(),
  expected: z.object({ title: z.string(), price: z.number(), stock: z.number().int() }).optional(),
  acceptBelowThreshold: z.boolean().optional(),
  legacyConsent: z.boolean().optional(),
});

export async function editOffer(id: string, raw: z.input<typeof EditInput>): Promise<EditResult> {
  try {
    const s = await requireSession();
    const input = EditInput.parse(raw);
    const row = await editableRow(id, s.accountIds);
    const admin = supabaseAdmin();
    const done: string[] = [];

    // Link Amazon: zmiana tylko w Wystawiarce (nic nie idzie do Allegro), także dla starego asortymentu.
    let amazonUrl: string | null = null;
    if (input.amazonUrl?.trim()) {
      const link = normalizeSourceUrl(input.amazonUrl);
      if (!link) return { ok: false, error: 'Nieprawidłowy link — wklej link https do strony produktu (Amazon z /dp/ i ASIN, Empik, Media Expert, Allegro lub inny sklep).' };
      amazonUrl = link.url;
    }
    if (amazonUrl !== row.amazon_url) {
      const { error } = await admin.from('offers').update({ amazon_url: amazonUrl, updated_at: new Date().toISOString() }).eq('id', row.id);
      if (error) return { ok: false, error: 'Nie udało się zapisać linku Amazon' };
      // Koszt z poprzedniej karty nie może być podstawą ceny: do nowego odczytu traktujemy go jako nieaktualny.
      // Błąd starej karty znika, a brak daty sprawdzenia stawia ofertę na początku kolejki odczytów.
      await admin.from('offer_amazon').update({ price_read_at: null, error: null, checked_at: null }).eq('offer_id', row.id);
      done.push(amazonUrl ? 'link Amazon' : 'usunięto link Amazon');
    }

    if (input.values && input.expected && !sameValues(input.values, input.expected)) {
      const v = input.values, exp = input.expected;
      const blocked = editBlocker({ legacy: !row.draft_id, legacyConsent: !!input.legacyConsent, fullAccess: s.fullAccess, titleOrStockChanged: v.title !== exp.title || v.stock !== exp.stock });
      if (blocked) return { ok: false, error: blocked };

      // Ponowna walidacja: zmiana dotyczy wartości widzianych w oknie; jeśli Allegro ma inne, prosimy o ponowne potwierdzenie.
      const path = `/sale/product-offers/${row.allegro_offer_id}`;
      const { data: live } = await allegro<AllegroOffer>(row.allegro_account_id, path);
      const current = readValues(live);
      if (!sameValues(current, exp)) return { ok: false, current, error: 'Oferta w Allegro zmieniła się od otwarcia okna. Sprawdź aktualne wartości i potwierdź ponownie.' };

      const priceChanged = Math.abs(v.price - exp.price) >= 0.005;
      // Marża dla nowej ceny (ten sam kalkulator i prowizja z Allegro co w kreatorze), gdy znamy koszt zakupu i kategorię:
      // ze szkicu, a dla starej oferty z ostatniego odczytu amazon.pl.
      let margin: PriceMargin | undefined;
      if (priceChanged) {
        const { data: basis } = row.draft_id
          ? await admin.from('drafts').select('purchase_gross, category_id').eq('id', row.draft_id).maybeSingle()
          : await admin.from('offer_amazon').select('purchase_gross:price').eq('offer_id', row.id).not('price_read_at', 'is', null).maybeSingle();
        const categoryId = basis && 'category_id' in basis ? basis.category_id : row.category_id;
        if (basis?.purchase_gross != null && categoryId) {
          const { thresholds, deliveryFeeGross, minProfitNet } = await pricingSettings();
          const purchaseGross = Number(basis.purchase_gross);
          const commissionGross = await commissionPreview(row.allegro_account_id, categoryId, v.price);
          const r = calculate({ saleGross: v.price, purchaseGross, commissionGross, deliveryFeeGross });
          margin = {
            priceGross: v.price, purchaseGross, commissionGross, profitNet: r.profitNet, marginPct: r.marginPct,
            requiredMarginPct: requiredMargin(v.price, thresholds), minProfitNet, meetsThreshold: meetsThreshold(v.price, r, thresholds, minProfitNet),
          };
          if (!margin.meetsThreshold) {
            if (!input.acceptBelowThreshold) {
              return {
                ok: false, margin, belowThreshold: true,
                error: `Cena ${v.price.toFixed(2)} zł daje marżę ${formatPct(r.marginPct)} i zarobek ${r.profitNet.toFixed(2)} zł — poniżej progu ${margin.requiredMarginPct}% lub minimum ${minProfitNet} zł. Potwierdź świadomie albo zmień cenę.`,
              };
            }
            if (!s.fullAccess) {
              return {
                ok: false, margin,
                error: 'Zatwierdzenie ceny poniżej progu marży wymaga roli szefostwa lub administratora.',
              };
            }
          }
        }
      }

      const body: Record<string, unknown> = {};
      if (v.title !== exp.title) body.name = v.title;
      if (priceChanged) body.sellingMode = { price: { amount: v.price.toFixed(2), currency: 'PLN' } };
      if (v.stock !== exp.stock) body.stock = { available: v.stock, unit: live.stock?.unit ?? 'UNIT' };

      const { data: approval, error: apErr } = await admin.from('approvals').insert({
        subject_type: 'offer_edit', subject_id: row.id, allegro_account_id: row.allegro_account_id, approved_by: s.userId,
        scope: { allegro_offer_id: row.allegro_offer_id, before: exp, after: v, margin: margin ?? null, accept_below_threshold: !!input.acceptBelowThreshold, legacy_offer: !row.draft_id, legacy_consent: !!input.legacyConsent },
      }).select('id').single();
      if (apErr || !approval) return { ok: false, error: 'Nie udało się zapisać decyzji — nic nie wysłano do Allegro. Spróbuj ponownie.' };
      const { data: op, error: opErr } = await admin.from('allegro_operations').insert({
        approval_id: approval.id, allegro_account_id: row.allegro_account_id, draft_id: row.draft_id, kind: 'edit_offer', status: 'sent', attempts: 1,
        idempotency_key: `edit_offer:${row.allegro_offer_id}:${approval.id}`, allegro_offer_id: row.allegro_offer_id, request: body,
      }).select('id').single();
      if (opErr || !op) return { ok: false, error: 'Nie udało się zapisać operacji — nic nie wysłano do Allegro. Spróbuj ponownie.' };
      // Po wysłaniu PATCH błąd odczytu potwierdzającego nie znaczy, że zmiana się nie udała.
      let sent = false;
      try {
        await allegro(row.allegro_account_id, path, { method: 'PATCH', body });
        sent = true;
        // Potwierdzenie wyniku: odczyt oferty po zmianie (Allegro może przetwarzać zmianę asynchronicznie).
        let after = current;
        for (let i = 0; i < 4; i++) {
          after = readValues((await allegro<AllegroOffer>(row.allegro_account_id, path)).data);
          if (sameValues(after, v)) break;
          await sleep(1000);
        }
        const confirmed = sameValues(after, v);
        await admin.from('allegro_operations').update({ status: confirmed ? 'confirmed' : 'uncertain', response: after, updated_at: new Date().toISOString() }).eq('id', op.id);
        await admin.from('offers').update({ title: after.title, price_gross: after.price, updated_at: new Date().toISOString() }).eq('id', row.id);
        if (!confirmed) {
          revalidatePath('/offers');
          return { ok: false, current: after, margin, error: 'Allegro przyjęło zmianę, ale jeszcze jej nie pokazuje. Sprawdź ofertę za chwilę.' };
        }
        if (priceChanged) await recalcOffer(row.id).catch(() => undefined);
        done.push('zmiany w Allegro');
      } catch (e) {
        const msg = e instanceof HttpError ? e.message : 'Brak odpowiedzi z Allegro';
        // Odrzucenie przed wykonaniem (4xx) to porażka; brak odpowiedzi lub błąd po wysłaniu — wynik nieznany.
        const failed = !sent && !(e instanceof AllegroError && e.status >= 500);
        await admin.from('allegro_operations').update({ status: failed ? 'failed' : 'uncertain', error: msg, updated_at: new Date().toISOString() }).eq('id', op.id);
        return { ok: false, error: failed ? msg : `${msg}. Nie wiadomo, czy Allegro zapisało zmianę — sprawdź ofertę w Allegro przed ponowieniem.` };
      }
    }

    revalidatePath('/offers');
    return done.length ? { ok: true, message: `Zapisano: ${done.join(', ')}` } : { ok: false, error: 'Brak zmian do zapisania' };
  } catch (e) {
    if (e instanceof z.ZodError) {
      return { ok: false, error: e.issues.some((i) => i.path[0] === 'amazonUrl')
        ? 'Link Amazon jest za długi — skopiuj krótszy link do karty produktu.'
        : 'Sprawdź pola: tytuł do 75 znaków, cena większa od zera, liczba sztuk całkowita.' };
    }
    return { ok: false, error: e instanceof HttpError || e instanceof ConfigError ? e.message : 'Nieoczekiwany błąd' };
  }
}
