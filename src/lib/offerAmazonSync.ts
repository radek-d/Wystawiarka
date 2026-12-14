import 'server-only';

import { parseDeliveryDate } from '@/lib/amazonDelivery';
import { recordDelivery } from '@/lib/deliverySync';
import { calculationSnapshot, pricingSettings, suggestPrice99 } from '@/lib/pricingServer';
import { supabaseAdmin } from '@/lib/supabase';

/** Zmiana ceny Amazon od tylu groszy zapisujemy jako nową cenę (z poprzednią do porównania). */
const PRICE_EPS = 0.01;

/**
 * Zapisuje odczyt karty amazon.pl dla oferty z linkiem Amazon (także starego asortymentu) i przelicza marżę dla aktualnej ceny Allegro.
 * W Allegro nic nie zmienia: przy marży poniżej progu zapisuje tylko propozycję ceny X,99. Dla ofert z Wystawiarki przekazuje też
 * termin dostawy do szkicu (recordDelivery ustawia czas wysyłki tylko w ofertach utworzonych przez Wystawiarkę).
 */
export async function recordOfferAmazon(offerId: string, read: { price: number | null; currency: string | null; deliveryText?: string | null; error?: string | null }) {
  const admin = supabaseAdmin();
  const { data: o } = await admin.from('offers').select('id, allegro_account_id, draft_id, category_id, price_gross').eq('id', offerId).single();
  if (!o) return { ok: false as const, error: 'Nie znaleziono oferty' };
  const now = new Date().toISOString();
  const base = { offer_id: o.id, allegro_account_id: o.allegro_account_id, checked_at: now };

  if (o.draft_id && (read.error || read.deliveryText !== undefined)) {
    await recordDelivery(o.draft_id, read.error ? { deliveryText: null, error: read.error } : { deliveryText: read.deliveryText ?? null }).catch(() => undefined);
  }
  if (read.error) {
    await admin.from('offer_amazon').upsert({ ...base, error: read.error.slice(0, 500) });
    return { ok: true as const, price: null };
  }
  const delivery = read.deliveryText === undefined ? {}
    : { delivery_text: read.deliveryText?.slice(0, 300) ?? null, delivery_date: parseDeliveryDate(read.deliveryText ?? null, now) };
  if (read.price == null || read.currency !== 'PLN') {
    const error = read.price == null ? 'Nie odczytano ceny z karty amazon.pl (produkt może być niedostępny)' : `Cena w walucie ${read.currency} — obsługujemy tylko PLN`;
    await admin.from('offer_amazon').upsert({ ...base, ...delivery, error });
    return { ok: true as const, price: null };
  }

  const { data: prev } = await admin.from('offer_amazon').select('price, price_read_at, prev_price, prev_read_at, price_changed_at').eq('offer_id', o.id).maybeSingle();
  const changed = prev?.price != null && Math.abs(Number(prev.price) - read.price) >= PRICE_EPS;
  const row: Record<string, unknown> = {
    ...base, ...delivery, error: null, price: read.price, price_read_at: now,
    prev_price: changed ? prev!.price : prev?.prev_price ?? null, prev_read_at: changed ? prev!.price_read_at : prev?.prev_read_at ?? null,
    price_changed_at: changed ? now : prev?.price_changed_at ?? null,
  };

  const sale = o.price_gross != null ? Number(o.price_gross) : null;
  if (!o.category_id || sale == null || sale <= 0) {
    row.calc_error = 'Brak kategorii lub ceny Allegro — nie da się policzyć marży';
  } else {
    try {
      const snap = await calculationSnapshot(o.allegro_account_id, o.category_id, sale, read.price);
      Object.assign(row, {
        sale_gross: sale, margin_pct: snap.result.marginPct, profit_net: snap.result.profitNet, required_margin_pct: snap.requiredMarginPct,
        below_threshold: !snap.meetsThreshold, calc_error: null, calculated_at: now, suggested_price: null,
      });
      if (!snap.meetsThreshold) {
        const { thresholds, deliveryFeeGross } = await pricingSettings();
        const sug = await suggestPrice99(o.allegro_account_id, o.category_id, read.price, deliveryFeeGross, thresholds);
        row.suggested_price = sug?.priceGross ?? null;
      }
    } catch (e) {
      row.calc_error = (e instanceof Error ? e.message : 'Błąd wyliczenia marży').slice(0, 300);
    }
  }
  await admin.from('offer_amazon').upsert(row);
  return { ok: true as const, price: read.price, changed };
}
