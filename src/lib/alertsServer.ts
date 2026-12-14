import 'server-only';

import { supabaseServer } from '@/lib/supabase';
import { deliveryDayLabel, handlingLabel } from '@/lib/amazonDelivery';
import { formatPLN } from '@/lib/pricingCalculator';
import type { Alert } from '@/lib/alerts';

/** Czas wysyłki od tylu godzin wzwyż oznaczamy jako długą dostawę z Amazona. */
const LONG_HANDLING_HOURS = 72;

/** Alerty konta z danych już zapisanych w bazie (zakres konta pilnuje RLS). */
export async function loadAlerts(accountId: string): Promise<Alert[]> {
  const sb = await supabaseServer();
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const [{ data: drafts }, { data: deliveries }, { data: ops }, { data: prices }] = await Promise.all([
    sb.from('drafts').select('id, title, status, last_error, allegro_offer_id, updated_at, calculation')
      .eq('allegro_account_id', accountId).order('updated_at', { ascending: false }).limit(1000),
    sb.from('draft_delivery').select('draft_id, delivery_date, handling_time, read_at, checked_at, error').eq('allegro_account_id', accountId),
    sb.from('allegro_operations').select('id, draft_id, allegro_offer_id, status, error, request, created_at')
      .eq('allegro_account_id', accountId).eq('kind', 'set_handling_time').gte('created_at', since).order('created_at', { ascending: false }).limit(300),
    sb.from('offer_amazon').select('offer_id, price, price_read_at, prev_price, price_changed_at, checked_at, error, sale_gross, margin_pct, profit_net, required_margin_pct, below_threshold, suggested_price, calc_error, offers(title, allegro_offer_id, draft_id, status, price_gross)')
      .eq('allegro_account_id', accountId).limit(2000),
  ]);
  const byId = new Map((drafts ?? []).map((d) => [d.id, d]));
  const title = (id: string | null) => (id && byId.get(id)?.title) || 'Szkic bez tytułu';
  const alerts: Alert[] = [];

  for (const d of drafts ?? []) {
    const base = { title: d.title || 'Szkic bez tytułu', offerId: d.allegro_offer_id, draftId: d.id, at: d.updated_at };
    if (d.status === 'ERROR') alerts.push({ ...base, id: `err:${d.id}`, type: 'publish_error', message: d.last_error || 'Nieznany błąd' });
    if (d.status === 'DELETED_IN_ALLEGRO') alerts.push({ ...base, id: `del:${d.id}`, type: 'deleted', message: 'Oferty nie ma już w Allegro. Szkic możesz usunąć w zakładce Szkice.' });
    const calc = d.calculation as { meetsThreshold?: boolean; requiredMarginPct?: number; result?: { marginPct?: number } } | null;
    if (d.allegro_offer_id && d.status !== 'DELETED_IN_ALLEGRO' && calc?.meetsThreshold === false) {
      alerts.push({ ...base, id: `margin:${d.id}`, type: 'low_margin',
        message: `Marża ${calc.result?.marginPct?.toFixed(2) ?? '?'}% — wymagane ${calc.requiredMarginPct ?? '?'}% i min. 10 zł zarobku.` });
    }
  }
  for (const x of deliveries ?? []) {
    const d = byId.get(x.draft_id);
    if (!d || d.status === 'DELETED_IN_ALLEGRO') continue;
    const base = { title: title(x.draft_id), offerId: d.allegro_offer_id, draftId: x.draft_id };
    if (!x.delivery_date && x.error) {
      alerts.push({ ...base, id: `nodel:${x.draft_id}`, type: 'delivery_missing', at: x.checked_at ?? x.read_at ?? d.updated_at, message: x.error });
    } else if (x.delivery_date && Number(x.handling_time?.match(/^PT(\d+)H$/)?.[1] ?? 0) >= LONG_HANDLING_HOURS) {
      alerts.push({ ...base, id: `long:${x.draft_id}`, type: 'delivery_long', at: x.read_at ?? d.updated_at,
        message: `Amazon dostarczy ${deliveryDayLabel(x.delivery_date)} → czas wysyłki w Allegro ${handlingLabel(x.handling_time)}.` });
    }
  }
  for (const x of prices ?? []) {
    const o = (Array.isArray(x.offers) ? x.offers[0] : x.offers) as { title: string | null; allegro_offer_id: string; draft_id: string | null; status: string | null; price_gross: number | null } | null;
    if (!o || o.status === 'DELETED' || o.status === 'ENDED') continue;
    const base = { title: o.title || o.allegro_offer_id, offerId: o.allegro_offer_id, draftId: o.draft_id };
    const read = x.price_read_at ? ` (odczyt ${new Date(x.price_read_at).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' })})` : '';
    if (x.error && x.checked_at && (!x.price_read_at || Date.parse(x.checked_at) > Date.parse(x.price_read_at))) {
      alerts.push({ ...base, id: `noprice:${x.offer_id}`, type: 'amazon_unavailable', at: x.checked_at,
        message: `${x.error}.${x.price != null ? ` Ostatnia znana cena ${formatPLN(Number(x.price))}${read}.` : ''}` });
    }
    if (x.price != null && x.prev_price != null && x.price_changed_at && Date.parse(x.price_changed_at) >= Date.parse(since)) {
      alerts.push({ ...base, id: `price:${x.offer_id}`, type: 'amazon_price', at: x.price_changed_at,
        message: `Koszt zakupu z ${formatPLN(Number(x.prev_price))} na ${formatPLN(Number(x.price))}${read}. Cena Allegro ${x.sale_gross != null ? formatPLN(Number(x.sale_gross)) : '—'}, marża ${x.margin_pct != null ? `${Number(x.margin_pct).toFixed(2)}%` : 'brak danych'}.` });
    }
    if (x.below_threshold && x.price_read_at) {
      alerts.push({ ...base, id: `omargin:${x.offer_id}`, type: 'low_margin', at: x.price_read_at,
        message: `Koszt Amazon ${formatPLN(Number(x.price))}, cena Allegro ${formatPLN(Number(x.sale_gross))}: marża ${Number(x.margin_pct).toFixed(2)}%, zarobek ${formatPLN(Number(x.profit_net))} — wymagane ${x.required_margin_pct}% i min. 10 zł.`
          + (x.suggested_price != null ? ` Sugerowana cena: ${formatPLN(Number(x.suggested_price))}.` : ' Nie znaleziono ceny spełniającej próg.')
          + (o.draft_id ? '' : ' Stara oferta spoza Wystawiarki — cenę zmień ręcznie w Allegro.') });
    }
  }
  for (const o of ops ?? []) {
    const req = o.request as { from?: string | null; delivery?: { handlingTime?: string } } | null;
    const change = `z ${handlingLabel(req?.from)} na ${handlingLabel(req?.delivery?.handlingTime)}`;
    const base = { title: title(o.draft_id), offerId: o.allegro_offer_id, draftId: o.draft_id, at: o.created_at };
    if (o.status === 'confirmed') alerts.push({ ...base, id: `op:${o.id}`, type: 'handling_changed', message: `Czas wysyłki w Allegro zmieniony ${change} (termin dostawy amazon.pl).` });
    else if (o.status === 'failed') alerts.push({ ...base, id: `op:${o.id}`, type: 'handling_failed', message: `Nie udało się zmienić czasu wysyłki ${change}: ${o.error ?? 'błąd Allegro'}` });
  }
  return alerts;
}
