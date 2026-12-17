import 'server-only';

import { handlingTimeFor, parseDeliveryDate } from '@/lib/amazonDelivery';
import { checkHandlingTime, DELIVERY_REFRESH_HOURS, recordDelivery } from '@/lib/deliverySync';
import { nextProposalStep, retryableReadError, UNAVAILABLE } from '@/lib/priceRules';
import { calculationSnapshot, pricingSettings, suggestPrice99 } from '@/lib/pricingServer';
import { supabaseAdmin } from '@/lib/supabase';

/** Zmiana ceny Amazon od tylu groszy zapisujemy jako nową cenę (z poprzednią do porównania). */
const PRICE_EPS = 0.01;

type OfferBase = { id: string; allegro_account_id: string; category_id: string | null; price_gross: number | string | null; price_manual_at: string | null };

/** Marża i sugerowana cena dla bieżącej ceny Allegro i podanego kosztu (pola offer_amazon). */
async function marginFields(o: OfferBase, purchase: number): Promise<Record<string, unknown>> {
  const sale = o.price_gross != null ? Number(o.price_gross) : null;
  if (!o.category_id || sale == null || sale <= 0) return { calc_error: 'Brak kategorii lub ceny Allegro — nie da się policzyć marży' };
  try {
    const snap = await calculationSnapshot(o.allegro_account_id, o.category_id, sale, purchase);
    const suggest = suggestPrice99(o.allegro_account_id, o.category_id, purchase, await pricingSettings());
    // Przy dobrej marży podpowiedź jest dodatkiem, więc jej błąd nie może zgubić wyliczonej marży.
    const suggestion = await (snap.meetsThreshold ? suggest.catch(() => null) : suggest);
    return {
      sale_gross: sale, margin_pct: snap.result.marginPct, profit_net: snap.result.profitNet, required_margin_pct: snap.requiredMarginPct, commission_gross: snap.input.commissionGross,
      below_threshold: !snap.meetsThreshold, calc_error: null, calculated_at: new Date().toISOString(), suggested_price: suggestion?.priceGross ?? null,
    };
  } catch (e) {
    return { calc_error: (e instanceof Error ? e.message : 'Błąd wyliczenia marży').slice(0, 300) };
  }
}

/** Zapisuje, zastępuje lub zamyka propozycję ceny po przeliczeniu marży. Ceny w Allegro nie zmienia. */
async function syncProposal(o: OfferBase, purchase: number, m: Record<string, unknown>) {
  if (m.calc_error) return;
  const admin = supabaseAdmin();
  // Cenę ustawioną w Allegro poza Wystawiarką zostawiamy: zamiast propozycji jest pytanie w Alertach.
  const now = { below: !!m.below_threshold && !o.price_manual_at, current_price: Number(m.sale_gross), proposed_price: (m.suggested_price as number | null) ?? null, purchase_gross: purchase };
  const { data: last } = await admin.from('price_proposals').select('id, status, current_price, proposed_price, purchase_gross')
    .eq('offer_id', o.id).order('created_at', { ascending: false }).limit(1).maybeSingle();
  const step = nextProposalStep(last, now);
  if (step === 'resolve' || step === 'replace') {
    await admin.from('price_proposals').update({ status: 'resolved', updated_at: new Date().toISOString() }).eq('id', last!.id).eq('status', 'open');
  }
  // Równoległy zapis tej samej propozycji odrzuca unikalny indeks (jedna aktywna na ofertę) — to nie błąd.
  if (step === 'create' || step === 'replace') {
    await admin.from('price_proposals').insert({ offer_id: o.id, allegro_account_id: o.allegro_account_id, current_price: now.current_price, proposed_price: now.proposed_price, purchase_gross: purchase });
  }
}

/** Ponowne przeliczenie z zapisanym kosztem, np. po zmianie ceny Allegro. */
export async function recalcOffer(offerId: string) {
  const admin = supabaseAdmin();
  const { data: o } = await admin.from('offers').select('id, allegro_account_id, category_id, price_gross, price_manual_at, offer_amazon(price)').eq('id', offerId).single();
  const a = (Array.isArray(o?.offer_amazon) ? o.offer_amazon[0] : o?.offer_amazon) as { price: number | null } | null | undefined;
  if (!o || a?.price == null) return;
  const m = await marginFields(o, Number(a.price));
  await admin.from('offer_amazon').update(m).eq('offer_id', o.id);
  await syncProposal(o, Number(a.price), m);
}

/** Po synchronizacji: przelicza marżę ofert, których cena w Allegro różni się od ceny z ostatniego wyliczenia. Zwraca ich liczbę. */
export async function recalcChangedPrices(accountId: string, limit = 50): Promise<number> {
  const { data } = await supabaseAdmin().from('offer_amazon').select('offer_id, sale_gross, offers!inner(price_gross)')
    .eq('allegro_account_id', accountId).not('sale_gross', 'is', null).is('calc_error', null).limit(2000);
  const changed = (data ?? []).filter((x) => {
    const o = (Array.isArray(x.offers) ? x.offers[0] : x.offers) as { price_gross: number | null } | null;
    return o?.price_gross != null && Math.abs(Number(o.price_gross) - Number(x.sale_gross)) >= PRICE_EPS / 2;
  }).slice(0, limit);
  for (const x of changed) await recalcOffer(x.offer_id);
  return changed.length;
}

/**
 * Zapisuje odczyt karty amazon.pl dla oferty z linkiem Amazon (także starego asortymentu) i przelicza marżę dla aktualnej ceny Allegro.
 * Ceny w Allegro nie zmienia: przy marży poniżej progu zapisuje tylko propozycję ceny X,99. Czasu wysyłki
 * też nie zmienia: porównuje go z terminem dostawy, a różnica czeka w Alertach na zatwierdzenie.
 */
export async function recordOfferAmazon(offerId: string, read: { price: number | null; currency: string | null; deliveryText?: string | null; unavailable?: boolean; error?: string | null }) {
  const admin = supabaseAdmin();
  const { data: o } = await admin.from('offers').select('id, allegro_account_id, allegro_offer_id, draft_id, category_id, price_gross, price_manual_at, amazon_url, status').eq('id', offerId).single();
  if (!o) return { ok: false as const, error: 'Nie znaleziono oferty' };
  const now = new Date().toISOString();
  const base = { offer_id: o.id, allegro_account_id: o.allegro_account_id, checked_at: now };
  // Chwilowy błąd przeglądarki: ostatni wynik zostaje, a oferta wraca do kolejki za około 20 minut.
  if (read.error && retryableReadError(read.error)) {
    const retryAt = new Date(Date.now() - DELIVERY_REFRESH_HOURS * 3_600_000 + 20 * 60_000).toISOString();
    await admin.from('offer_amazon').upsert({ ...base, checked_at: retryAt });
    return { ok: true as const, price: null, retry: true };
  }

  // Wynik porównania czasu wysyłki z Allegro do komunikatu po ręcznym odświeżeniu; jego błąd nie blokuje zapisu ceny.
  let handling: string | null = null;
  const failed = () => 'błąd: Allegro nie odpowiedziało';
  if (o.draft_id && (read.error || read.deliveryText !== undefined)) {
    handling = await recordDelivery(o.draft_id, read.error ? { deliveryText: null, error: read.error } : { deliveryText: read.deliveryText ?? null })
      .then((r) => (r.ok ? r.applied : null), failed);
  }
  if (read.error) {
    await admin.from('offer_amazon').upsert({ ...base, error: read.error.slice(0, 500) });
    return { ok: true as const, price: null };
  }
  const delivery = read.deliveryText === undefined ? {}
    : { delivery_text: read.deliveryText?.slice(0, 300) ?? null, delivery_date: parseDeliveryDate(read.deliveryText ?? null, now) };
  if (read.unavailable || read.price == null || read.currency !== 'PLN') {
    const error = read.unavailable ? UNAVAILABLE : read.price == null ? 'Nie odczytano ceny z karty amazon.pl (produkt może być niedostępny)' : `Cena w walucie ${read.currency} — obsługujemy tylko PLN`;
    await admin.from('offer_amazon').upsert({ ...base, ...delivery, error });
    return { ok: true as const, price: null, handling };
  }

  const { data: prev } = await admin.from('offer_amazon').select('price, price_read_at, prev_price, prev_read_at, price_changed_at, error').eq('offer_id', o.id).maybeSingle();
  const changed = prev?.price != null && Math.abs(Number(prev.price) - read.price) >= PRICE_EPS;
  const row: Record<string, unknown> = {
    ...base, ...delivery, error: null, price: read.price, price_read_at: now,
    prev_price: changed ? prev!.price : prev?.prev_price ?? null, prev_read_at: changed ? prev!.price_read_at : prev?.prev_read_at ?? null,
    price_changed_at: changed ? now : prev?.price_changed_at ?? null,
  };

  const margin = await marginFields(o, read.price);
  await admin.from('offer_amazon').upsert({ ...row, ...margin });
  if (o.status !== 'ENDED') await syncProposal(o, read.price, margin);
  // Każdy kolejny powrót produktu to nowe zdarzenie: alert o wznowieniu jest znów nieprzeczytany.
  else if (prev?.error === UNAVAILABLE) await admin.from('alert_reads').delete().eq('allegro_account_id', o.allegro_account_id).eq('alert_id', `resume:${o.id}`);
  if (!o.draft_id && o.amazon_url && 'delivery_date' in delivery && delivery.delivery_date) {
    handling = await checkHandlingTime(o.allegro_account_id, o.allegro_offer_id, handlingTimeFor(delivery.delivery_date, now)).catch(failed);
  }

  // Karta źródła Amazon i historia cen zakupu (wpis przy pierwszym odczycie i przy każdej zmianie).
  const { data: source } = o.amazon_url
    ? await admin.from('amazon_sources').update({ last_price: read.price, currency: 'PLN', price_read_at: now, checked_at: now, last_error: null }).eq('url_normalized', o.amazon_url).select('id').maybeSingle()
    : { data: null };
  if (changed || prev?.price == null) {
    await admin.from('amazon_price_history').insert({ offer_id: o.id, allegro_account_id: o.allegro_account_id, amazon_source_id: source?.id ?? null, price: read.price, read_at: now });
  }
  return { ok: true as const, price: read.price, changed, handling };
}
