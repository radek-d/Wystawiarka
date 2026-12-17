import 'server-only';

import { allegro } from '@/lib/allegroClient';
import { ALLEGRO_HANDLING_HOURS, handlingLabel, handlingTimeFor, legacyHandling, parseDeliveryDate } from '@/lib/amazonDelivery';
import { logDiagnostic } from '@/lib/diagnosticsServer';
import { handlingBlocker, retryableReadError } from '@/lib/priceRules';
import { supabaseAdmin, type Session } from '@/lib/supabase';

/** Odczyt starszy niż tyle godzin jest odświeżany przez wtyczkę (każda karta amazon.pl około 12 razy na dobę). */
export const DELIVERY_REFRESH_HOURS = 2;
/** Przy publikacji termin z odczytu starszego niż tyle godzin nie jest używany (zostaje czas wysyłki z ustawień konta). */
export const DELIVERY_FRESH_HOURS = 48;

type Offer = {
  external?: { id?: string } | null;
  publication?: { status?: string } | null;
  delivery?: { shippingRates?: { id?: string } | null; handlingTime?: string | null } | null;
};

/**
 * Zapisuje termin dostawy z amazon.pl dla szkicu. Gdy szkic ma już ofertę utworzoną przez Wystawiarkę,
 * porównuje czas wysyłki w Allegro z wyliczonym z terminu. Zmiana czeka na zatwierdzenie w Alertach (decyzja Tomka 16.12.2026).
 */
export async function recordDelivery(draftId: string, read: { deliveryText: string | null; error?: string | null }) {
  const admin = supabaseAdmin();
  const { data: d } = await admin.from('drafts').select('id, allegro_account_id, allegro_offer_id').eq('id', draftId).single();
  if (!d) return { ok: false as const, error: 'Nie znaleziono szkicu' };

  const now = new Date().toISOString();
  if (read.error && retryableReadError(read.error)) {
    // Chwilowy błąd przeglądarki: ostatni wynik zostaje, a szkic wraca do kolejki za około 20 minut.
    const retryAt = new Date(Date.now() - DELIVERY_REFRESH_HOURS * 3_600_000 + 20 * 60_000).toISOString();
    await admin.from('draft_delivery').upsert({ draft_id: d.id, allegro_account_id: d.allegro_account_id, checked_at: retryAt });
    return { ok: true as const, deliveryDate: null, handlingTime: null, applied: null };
  }
  if (read.error) {
    await admin.from('draft_delivery').upsert({ draft_id: d.id, allegro_account_id: d.allegro_account_id, checked_at: now, error: read.error.slice(0, 500) });
    return { ok: true as const, deliveryDate: null, handlingTime: null, applied: null };
  }
  const deliveryDate = parseDeliveryDate(read.deliveryText, now);
  const handlingTime = deliveryDate ? handlingTimeFor(deliveryDate, now) : null;
  await admin.from('draft_delivery').upsert({
    draft_id: d.id, allegro_account_id: d.allegro_account_id, delivery_date: deliveryDate, delivery_text: read.deliveryText?.slice(0, 300) ?? null,
    read_at: now, checked_at: now, handling_time: handlingTime,
    error: deliveryDate ? null : 'Sklep nie podaje terminu dostawy (produkt może być niedostępny). Możesz ustawić czas wysyłki ręcznie.',
  });

  if (!d.allegro_offer_id || !handlingTime) return { ok: true as const, deliveryDate, handlingTime, applied: null };
  return { ok: true as const, deliveryDate, handlingTime, applied: await checkHandlingTime(d.allegro_account_id, d.allegro_offer_id, handlingTime) };
}

const offerPath = (offerId: string) => `/sale/product-offers/${encodeURIComponent(offerId)}`;

/** Porównuje czas wysyłki w Allegro z wyliczonym z dostawy Amazona. Tylko odczyt: zmianę zatwierdza człowiek w Alertach. */
export async function checkHandlingTime(accountId: string, offerId: string, wanted: string): Promise<string> {
  const { data: offer } = await allegro<Offer>(accountId, offerPath(offerId));
  if (offer.publication?.status === 'ENDED') return 'pominięto: oferta zakończona';
  const current = offer.delivery?.handlingTime ?? null;
  await supabaseAdmin().from('offers').update({ handling_time: current, handling_read_at: new Date().toISOString() }).eq('allegro_account_id', accountId).eq('allegro_offer_id', offerId);
  return current === wanted ? 'bez zmian' : `do zatwierdzenia w Alertach, z ${handlingLabel(current)} na ${handlingLabel(wanted)}`;
}

/** Wysyła do Allegro czas wysyłki zatwierdzony w Alertach (stare i nowe oferty). Zwraca komunikat błędu albo null. */
export async function approveHandlingTime(s: Session, offerRowId: string, from: string, to: string, manual = false): Promise<string | null> {
  const admin = supabaseAdmin();
  const { data: o } = await admin.from('offers').select('id, allegro_account_id, allegro_offer_id, draft_id, amazon_url').eq('id', offerRowId).maybeSingle();
  if (!o || !s.accountIds.includes(o.allegro_account_id)) return 'Nie znaleziono oferty.';
  if (!o.draft_id && !o.amazon_url) return 'Ta oferta nie ma już linku Amazon.';
  let wanted: string | null, readAt: string | null;
  if (o.draft_id) {
    const { data } = await admin.from('draft_delivery').select('handling_time, read_at').eq('draft_id', o.draft_id).maybeSingle();
    [wanted, readAt] = [data?.handling_time ?? null, data?.read_at ?? null];
  } else {
    const { data } = await admin.from('offer_amazon').select('delivery_date, price_read_at, error').eq('offer_id', o.id).maybeSingle();
    [wanted, readAt] = [data ? legacyHandling(data) : null, data?.price_read_at ?? null];
  }
  const { data: offer } = await allegro<Offer>(o.allegro_account_id, offerPath(o.allegro_offer_id));
  if (offer.publication?.status === 'ENDED') return 'Ta oferta jest zakończona w Allegro.';
  if (o.draft_id && offer.external?.id !== o.draft_id) return 'Ta oferta w Allegro nie należy do tego szkicu.';
  const current = offer.delivery?.handlingTime ?? null;
  const saveCurrent = (handling_time: string | null) => admin.from('offers').update({ handling_time, handling_read_at: new Date().toISOString() }).eq('id', o.id);
  // Ręczny wybór (sklep bez terminu dostawy, D32): wartość z listy Allegro, a obecny czas taki, jaki widziała osoba zatwierdzająca.
  const blocked = manual
    ? (!ALLEGRO_HANDLING_HOURS.some((h) => `PT${h}H` === to) ? 'Wybierz czas wysyłki z listy.'
      : from && current !== from ? 'Czas wysyłki w Allegro zmienił się w międzyczasie. Odśwież stronę i wybierz ponownie.' : null)
    : handlingBlocker({ from, to, current, wanted, readAt });
  if (blocked) {
    await saveCurrent(current);
    return blocked;
  }

  const { data: approval } = await admin.from('approvals').insert({
    subject_type: 'offer_edit', subject_id: o.id, allegro_account_id: o.allegro_account_id, approved_by: s.userId,
    scope: { allegro_offer_id: o.allegro_offer_id, legacy: !o.draft_id, handling_time: { from, to } },
  }).select('id').single();
  const request = { delivery: { ...offer.delivery, handlingTime: to } };
  const { data: op } = approval ? await admin.from('allegro_operations').insert({
    approval_id: approval.id, allegro_account_id: o.allegro_account_id, draft_id: o.draft_id, kind: 'set_handling_time', allegro_offer_id: o.allegro_offer_id, status: 'sent',
    idempotency_key: `handling:${o.allegro_offer_id}:${approval.id}`, request: { from: current, ...(manual ? { manual: true } : {}), ...request },
  }).select('id').single() : { data: null };
  if (!op) return 'Nie udało się zapisać decyzji. Nic nie wysłano do Allegro.';
  try {
    await allegro(o.allegro_account_id, offerPath(o.allegro_offer_id), { method: 'PATCH', body: request });
  } catch (e) {
    const error = e instanceof Error ? e.message : 'Błąd Allegro';
    await admin.from('allegro_operations').update({ status: 'failed', error, updated_at: new Date().toISOString() }).eq('id', op.id);
    await logDiagnostic({ module: 'allegro_handling_time', code: 'FAILED', message: error, accountId: o.allegro_account_id, draftId: o.draft_id, offerId: o.allegro_offer_id, operationId: op.id });
    return error;
  }
  await admin.from('allegro_operations').update({ status: 'confirmed', updated_at: new Date().toISOString() }).eq('id', op.id);
  await saveCurrent(to);
  return null;
}

/** Czas wysyłki do nowej oferty: z świeżego terminu dostawy Amazona, a bez niego null (wtedy wartość z ustawień konta). */
export async function freshHandlingTime(draftId: string): Promise<string | null> {
  const { data } = await supabaseAdmin().from('draft_delivery').select('handling_time, read_at').eq('draft_id', draftId).maybeSingle();
  if (!data?.handling_time || !data.read_at) return null;
  return Date.now() - Date.parse(data.read_at) <= DELIVERY_FRESH_HOURS * 3_600_000 ? data.handling_time : null;
}
