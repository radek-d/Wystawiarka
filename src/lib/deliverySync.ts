import 'server-only';

import { allegro } from '@/lib/allegroClient';
import { handlingLabel, handlingTimeFor, parseDeliveryDate } from '@/lib/amazonDelivery';
import { logDiagnostic } from '@/lib/diagnosticsServer';
import { supabaseAdmin } from '@/lib/supabase';

/** Odczyt starszy niż tyle godzin jest odświeżany przez wtyczkę. */
export const DELIVERY_REFRESH_HOURS = 6;
/** Przy publikacji termin z odczytu starszego niż tyle godzin nie jest używany (zostaje czas wysyłki z ustawień konta). */
export const DELIVERY_FRESH_HOURS = 48;

type Offer = {
  external?: { id?: string } | null;
  publication?: { status?: string } | null;
  delivery?: { shippingRates?: { id?: string } | null; handlingTime?: string | null } | null;
};

/**
 * Zapisuje termin dostawy z amazon.pl dla szkicu. Gdy szkic ma już ofertę utworzoną przez Wystawiarkę,
 * ustawia w Allegro czas wysyłki wyliczony z terminu (decyzja Tomka 11.12.2026: automatycznie, bez akceptacji).
 * Oferta szkicu musi mieć external.id równe id szkicu. Stare oferty z linkiem Amazon obsługuje recordOfferAmazon.
 */
export async function recordDelivery(draftId: string, read: { deliveryText: string | null; error?: string | null }) {
  const admin = supabaseAdmin();
  const { data: d } = await admin.from('drafts').select('id, allegro_account_id, allegro_offer_id').eq('id', draftId).single();
  if (!d) return { ok: false as const, error: 'Nie znaleziono szkicu' };

  const now = new Date().toISOString();
  if (read.error) {
    await admin.from('draft_delivery').upsert({ draft_id: d.id, allegro_account_id: d.allegro_account_id, checked_at: now, error: read.error.slice(0, 500) });
    return { ok: true as const, deliveryDate: null, handlingTime: null, applied: null };
  }
  const deliveryDate = parseDeliveryDate(read.deliveryText, now);
  const handlingTime = deliveryDate ? handlingTimeFor(deliveryDate, now) : null;
  await admin.from('draft_delivery').upsert({
    draft_id: d.id, allegro_account_id: d.allegro_account_id, delivery_date: deliveryDate, delivery_text: read.deliveryText?.slice(0, 300) ?? null,
    read_at: now, checked_at: now, handling_time: handlingTime,
    error: deliveryDate ? null : 'Brak terminu dostawy na amazon.pl (produkt może być niedostępny)',
  });

  if (!d.allegro_offer_id || !handlingTime) return { ok: true as const, deliveryDate, handlingTime, applied: null };
  return { ok: true as const, deliveryDate, handlingTime, applied: await applyHandlingTime(d.id, d.allegro_account_id, d.allegro_offer_id, handlingTime) };
}

/** draftId null: stara oferta, w której człowiek dopisał link Amazon (decyzja Tomka 16.12.2026). Innych starych ofert nie wolno tu podawać. */
export async function applyHandlingTime(draftId: string | null, accountId: string, offerId: string, handlingTime: string): Promise<string> {
  const admin = supabaseAdmin();
  const path = `/sale/product-offers/${encodeURIComponent(offerId)}`;
  const { data: offer } = await allegro<Offer>(accountId, path);
  if (draftId && offer.external?.id !== draftId) return 'pominięto: oferta spoza Wystawiarki';
  if (offer.publication?.status === 'ENDED') return 'pominięto: oferta zakończona';
  const current = offer.delivery?.handlingTime ?? null;
  const markApplied = async () => {
    if (draftId) await admin.from('draft_delivery').update({ applied_handling_time: handlingTime, applied_at: new Date().toISOString() }).eq('draft_id', draftId);
  };
  if (current === handlingTime) {
    await markApplied();
    return 'bez zmian';
  }
  const request = { delivery: { ...offer.delivery, handlingTime } };
  const { data: op } = await admin.from('allegro_operations').insert({
    allegro_account_id: accountId, draft_id: draftId, kind: 'set_handling_time', allegro_offer_id: offerId, status: 'sent',
    idempotency_key: `handling:${draftId ?? offerId}:${handlingTime}:${Date.now()}`, request: { from: current, ...request },
  }).select('id').single();
  try {
    await allegro(accountId, path, { method: 'PATCH', body: request });
    await admin.from('allegro_operations').update({ status: 'confirmed', updated_at: new Date().toISOString() }).eq('id', op?.id ?? '');
    await markApplied();
    await admin.from('offers').update({ handling_time: handlingTime, handling_read_at: new Date().toISOString() }).eq('allegro_account_id', accountId).eq('allegro_offer_id', offerId);
    return `zmieniono z ${handlingLabel(current)} na ${handlingLabel(handlingTime)}`;
  } catch (e) {
    const error = e instanceof Error ? e.message : 'Błąd Allegro';
    await admin.from('allegro_operations').update({ status: 'failed', error, updated_at: new Date().toISOString() }).eq('id', op?.id ?? '');
    await logDiagnostic({ module: 'allegro_handling_time', code: 'FAILED', message: error, accountId, draftId, offerId, operationId: op?.id });
    return `błąd: ${error}`;
  }
}

/** Czas wysyłki do nowej oferty: z świeżego terminu dostawy Amazona, a bez niego null (wtedy wartość z ustawień konta). */
export async function freshHandlingTime(draftId: string): Promise<string | null> {
  const { data } = await supabaseAdmin().from('draft_delivery').select('handling_time, read_at').eq('draft_id', draftId).maybeSingle();
  if (!data?.handling_time || !data.read_at) return null;
  return Date.now() - Date.parse(data.read_at) <= DELIVERY_FRESH_HOURS * 3_600_000 ? data.handling_time : null;
}
