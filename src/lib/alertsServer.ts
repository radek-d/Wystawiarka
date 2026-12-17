import 'server-only';

import { supabaseServer } from '@/lib/supabase';
import { deliveryDayLabel, handlingLabel, legacyHandling } from '@/lib/amazonDelivery';
import { formatPct, formatPLN, meetsThreshold, requiredMargin } from '@/lib/pricingCalculator';
import { pricingSettings } from '@/lib/pricingServer';
import { withReads, type Alert, type RawAlert } from '@/lib/alerts';
import { asksAboutManualPrice, costChangeSettled, priceAfterReturn, UNAVAILABLE, UNAVAILABLE_PRICE, unavailableAlertType } from '@/lib/priceRules';
import { syncIsLate } from '@/lib/diagnostics';

/** Czas wysyłki od tylu godzin wzwyż oznaczamy jako długą dostawę z Amazona. */
const LONG_HANDLING_HOURS = 72;

type OfferRef = { title: string | null; allegro_offer_id: string; draft_id: string | null };
/** Wynik funkcji alerts_data w bazie: wszystkie dane do alertów jednym zapytaniem, z regułami RLS. */
type AlertsData = {
  drafts: { id: string; title: string | null; status: string; last_error: string | null; allegro_offer_id: string | null; updated_at: string; calculation: unknown }[];
  deliveries: { draft_id: string; delivery_date: string | null; handling_time: string | null; read_at: string | null; checked_at: string | null; error: string | null }[];
  ops: { id: string; draft_id: string | null; allegro_offer_id: string; status: string; error: string | null; request: unknown; created_at: string }[];
  prices: { offer_id: string; price: number | null; price_read_at: string | null; prev_price: number | null; price_changed_at: string | null; checked_at: string | null; error: string | null;
    sale_gross: number | null; margin_pct: number | null; profit_net: number | null; below_threshold: boolean | null; suggested_price: number | null; delivery_date: string | null;
    offers: (OfferRef & { status: string | null; price_gross: number | null; handling_time: string | null }) | null }[];
  proposals: { id: string; offer_id: string; status: string; current_price: number | null; final_price: number | null; error: string | null; decided_at: string | null; created_at: string;
    offers: OfferRef | null; profiles: { full_name: string | null; email: string | null } | null }[];
  own: { id: string; draft_id: string; handling_time: string | null; status: string | null }[];
  manual: (OfferRef & { id: string; status: string | null; price_gross: number | null; price_manual_at: string; price_manual_from: number | null; price_manual_kept_at: string | null; price_manual_kept_cost: number | null })[];
  /** Pusty dla pracownicy: RLS oddaje stan synchronizacji tylko szefostwu i administratorowi. */
  sync: { last_sync_at: string | null; last_error: string | null; updated_at: string } | null;
  reads: { alert_id: string; version: string }[];
};

/** Alerty konta z danych już zapisanych w bazie (zakres konta pilnuje RLS). */
export async function loadAlerts(accountId: string): Promise<Alert[]> {
  const sb = await supabaseServer();
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const [{ data, error }, { thresholds, minProfitNet }] = await Promise.all([sb.rpc('alerts_data', { p_account: accountId }), pricingSettings()]);
  if (error) throw new Error(`alerts_data: ${error.message}`);
  const { drafts, deliveries, ops, prices, proposals, own, sync, reads, manual } = data as AlertsData;
  const manualIds = new Set(manual.map((o) => o.id as string));
  const latest = new Map<string, NonNullable<typeof proposals>[number]>();
  for (const p of proposals) if (!latest.has(p.offer_id)) latest.set(p.offer_id, p);
  const rowByDraft = new Map(own.map((o) => [o.draft_id as string, o.id as string]));
  const handlingByDraft = new Map(own.map((o) => [o.draft_id as string, o.handling_time as string | null]));
  const pendingHandling = (base: { title: string; offerId: string | null; draftId: string | null }, offerRowId: string, from: string, to: string, day: string, at: string): RawAlert => ({
    ...base, id: `handling:${offerRowId}`, type: 'handling_pending', version: `${from}|${to}`, at, handling: { offerRowId, from, to },
    message: `Amazon dostarczy ${deliveryDayLabel(day)}. Czas wysyłki w Allegro: z ${handlingLabel(from)} na ${handlingLabel(to)}. Bez zatwierdzenia nic się nie zmieni.` });
  const endedDrafts = new Set(own.filter((o) => o.status === 'ENDED').map((o) => o.draft_id as string));
  const priced = new Set(prices.filter((x) => x.margin_pct != null).map((x) => x.offer_id as string));
  const low = (price: number, marginPct: number, profitNet: number) => !meetsThreshold(price, { marginPct, profitNet }, thresholds, minProfitNet);
  const suggested = (x: { suggested_price: number | null; sale_gross: number | null }) =>
    x.suggested_price != null && Number(x.suggested_price) !== Number(x.sale_gross) ? Number(x.suggested_price) : undefined;
  const action = (offerRowId: string) => {
    const p = latest.get(offerRowId);
    return { offerRowId, proposal: p ? { id: p.id as string, status: p.status as string } : null };
  };
  // Czas wysyłki ustawiony z Alertów w ostatnich 30 dniach: alert o braku terminu dostawy już załatwiony.
  const handled = new Set(ops.filter((o) => o.status === 'confirmed').map((o) => o.allegro_offer_id as string));
  const byId = new Map(drafts.map((d) => [d.id, d]));
  const title = (id: string | null) => (id && byId.get(id)?.title) || 'Szkic bez tytułu';
  const alerts: RawAlert[] = [];
  if (sync && (sync.last_error || syncIsLate(sync.last_sync_at))) {
    alerts.push({ id: 'sync', type: 'sync_problem', title: 'Synchronizacja ofert z Allegro', at: sync.updated_at, version: `${sync.last_sync_at}|${sync.last_error}`, offerId: null, draftId: null,
      message: `${sync.last_error ?? 'Synchronizacja nie działa zgodnie z harmonogramem'}. Ostatnia udana: ${sync.last_sync_at ? new Date(sync.last_sync_at).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' }) : 'brak'}. Szczegóły w Diagnostyce.` });
  }

  for (const d of drafts) {
    const base = { title: d.title || 'Szkic bez tytułu', offerId: d.allegro_offer_id, draftId: d.id, at: d.updated_at };
    if (d.status === 'ERROR') alerts.push({ ...base, id: `err:${d.id}`, type: 'publish_error', version: d.updated_at, message: d.last_error || 'Nieznany błąd' });
    if (d.status === 'DELETED_IN_ALLEGRO') alerts.push({ ...base, id: `del:${d.id}`, type: 'deleted', message: 'Oferty nie ma już w Allegro. Szkic możesz usunąć w zakładce Szkice.' });
    const calc = d.calculation as { meetsThreshold?: boolean; requiredMarginPct?: number; result?: { marginPct?: number } } | null;
    // Gdy jest odczyt ceny Amazon dla oferty, marżę pokazuje alert z aktualnym kosztem (niżej), nie migawka ze szkicu.
    const offerRowId = rowByDraft.get(d.id);
    if (d.allegro_offer_id && d.status !== 'DELETED_IN_ALLEGRO' && calc?.meetsThreshold === false && !(offerRowId && (priced.has(offerRowId) || manualIds.has(offerRowId)))) {
      alerts.push({ ...base, id: `margin:${d.id}`, type: 'low_margin', version: `${calc.result?.marginPct ?? ''}`, price: offerRowId ? action(offerRowId) : undefined,
        message: `Marża ${calc.result?.marginPct?.toFixed(2) ?? '?'}% — wymagane ${calc.requiredMarginPct ?? '?'}% i min. ${formatPLN(minProfitNet)} zarobku.` });
    }
  }
  for (const x of deliveries) {
    const d = byId.get(x.draft_id);
    if (!d || d.status === 'DELETED_IN_ALLEGRO' || endedDrafts.has(d.id)) continue;
    const base = { title: title(x.draft_id), offerId: d.allegro_offer_id, draftId: x.draft_id };
    const rowId = rowByDraft.get(x.draft_id);
    const inAllegro = handlingByDraft.get(x.draft_id) ?? null;
    if (!x.delivery_date && x.error) {
      if (d.allegro_offer_id && handled.has(d.allegro_offer_id)) continue;
      alerts.push({ ...base, id: `nodel:${x.draft_id}`, type: 'delivery_missing', version: `${x.read_at}|${x.error}`, at: x.checked_at ?? x.read_at ?? d.updated_at, message: x.error,
        manualHandling: rowId ? { offerRowId: rowId, from: inAllegro ?? '' } : undefined });
    } else if (rowId && x.delivery_date && x.handling_time && x.read_at && inAllegro && x.handling_time !== inAllegro) {
      alerts.push(pendingHandling(base, rowId, inAllegro, x.handling_time, x.delivery_date, x.read_at));
    } else if (x.delivery_date && Number(x.handling_time?.match(/^PT(\d+)H$/)?.[1] ?? 0) >= LONG_HANDLING_HOURS) {
      alerts.push({ ...base, id: `long:${x.draft_id}`, type: 'delivery_long', version: x.handling_time ?? '', at: x.read_at ?? d.updated_at,
        message: `Amazon dostarczy ${deliveryDayLabel(x.delivery_date)} → czas wysyłki w Allegro ${handlingLabel(x.handling_time)}.` });
    }
  }
  for (const x of prices) {
    const o = (Array.isArray(x.offers) ? x.offers[0] : x.offers) as { title: string | null; allegro_offer_id: string; draft_id: string | null; status: string | null; price_gross: number | null; handling_time: string | null } | null;
    if (!o || o.status === 'DELETED') continue;
    const base = { title: o.title || o.allegro_offer_id, offerId: o.allegro_offer_id, draftId: o.draft_id };
    const sale = o.price_gross != null ? Number(o.price_gross) : null;
    if (o.status === 'ENDED') {
      // Także oferta zakończona i zdjęta z rejestru w Wystawiarce: wznowienie przywraca ją do rejestru.
      if (!x.error && x.price != null && x.price_read_at) {
        const price = priceAfterReturn(sale, x.suggested_price != null ? Number(x.suggested_price) : null);
        const handling = legacyHandling(x);
        alerts.push({ ...base, id: `resume:${x.offer_id}`, type: 'resume_offer', at: x.price_read_at, resume: x.offer_id,
          message: `Amazon ma ten produkt za ${formatPLN(Number(x.price))}, a oferta w Allegro jest zakończona.${price != null ? ` Cena po wznowieniu: ${formatPLN(price)}.` : ''}${handling ? ` Czas wysyłki: ${handlingLabel(handling)}.` : ''} Bez zatwierdzenia nic się nie zmieni.` });
      }
      continue;
    }
    if (x.error === UNAVAILABLE) {
      const kind = unavailableAlertType(sale);
      if (sale != null && kind === 'amazon_link') {
        alerts.push({ ...base, id: `relink:${x.offer_id}`, type: 'amazon_link', version: `${x.price_read_at}`, at: x.checked_at ?? since, relink: x.offer_id,
          message: `Amazon nie ma tego produktu pod obecnym linkiem, a oferta stoi na ${formatPLN(sale)}, żeby nikt jej nie kupił. Jeśli ten sam produkt jest pod innym linkiem amazon.pl, podaj go: Wystawiarka odczyta cenę i zaproponuje nową.` });
      } else if (sale != null && kind === 'out_of_stock') {
        alerts.push({ ...base, id: `out:${x.offer_id}`, type: 'out_of_stock', version: `${x.price_read_at}`, at: x.checked_at ?? since, relink: x.offer_id,
          price: x.price != null ? { ...action(x.offer_id), proposal: null, suggested: UNAVAILABLE_PRICE } : undefined,
          message: `Amazon nie ma teraz tego produktu, a w Allegro nadal można go kupić za ${formatPLN(sale)}. Podnieś cenę do ${formatPLN(UNAVAILABLE_PRICE)}, żeby nikt go nie zamówił.`
            + (x.price != null ? '' : ' Kosztu zakupu nigdy nie odczytano, więc cenę zmień w Ofertach przyciskiem „Edytuj”.')
            + ' Możesz też podać nowy link Amazon do tego samego produktu.' });
      }
      continue;
    }
    // Bez odczytu (np. zaraz po zmianie linku) nie wiadomo jeszcze, czy produkt wrócił.
    if (!x.error && x.price_read_at && sale === UNAVAILABLE_PRICE && !manualIds.has(x.offer_id)) {
      const last = latest.get(x.offer_id);
      const before = last?.status === 'confirmed' && Number(last.final_price) === UNAVAILABLE_PRICE ? Number(last.current_price) : null;
      const back = priceAfterReturn(before, x.suggested_price != null ? Number(x.suggested_price) : null);
      alerts.push({ ...base, id: `back:${x.offer_id}`, type: 'back_in_stock', version: `${last?.id}`, at: x.price_read_at ?? since, price: { offerRowId: x.offer_id, proposal: null, suggested: back ?? undefined },
        message: `Amazon znów ma ten produkt za ${formatPLN(Number(x.price))}, a w Allegro jest cena ${formatPLN(sale)} z czasu niedostępności.${before != null ? ` Wcześniej: ${formatPLN(before)}.` : ''}` });
    }
    // Stara oferta, której sklep nie podaje terminu dostawy (D32): czas wysyłki do wybrania ręcznie.
    if (!o.draft_id && !x.error && x.price != null && x.price_read_at && !x.delivery_date && !handled.has(o.allegro_offer_id)) {
      alerts.push({ ...base, id: `nodate:${x.offer_id}`, type: 'delivery_missing', version: 'nodate', at: x.price_read_at, manualHandling: { offerRowId: x.offer_id, from: o.handling_time ?? '' },
        message: `Sklep nie podaje terminu dostawy tego produktu, więc Wystawiarka nie wyliczy czasu wysyłki. Wybierz go ręcznie${o.handling_time ? ` (teraz w Allegro: ${handlingLabel(o.handling_time)})` : ''}.` });
    }
    const wanted = o.draft_id ? null : legacyHandling(x);
    // Bez znanego czasu wysyłki z Allegro nie ma czego porównać; zapisuje go najbliższy odczyt.
    if (wanted && o.handling_time && wanted !== o.handling_time) alerts.push(pendingHandling(base, x.offer_id, o.handling_time, wanted, x.delivery_date!, x.price_read_at!));
    const read = x.price_read_at ? ` (odczyt ${new Date(x.price_read_at).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' })})` : '';
    if (x.error && x.checked_at && (!x.price_read_at || Date.parse(x.checked_at) > Date.parse(x.price_read_at))) {
      alerts.push({ ...base, id: `noprice:${x.offer_id}`, type: 'amazon_unavailable', version: `${x.price_read_at}|${x.error}`, at: x.checked_at, relink: x.offer_id,
        message: `${x.error.replace(/\.+$/, '')}.${x.price != null ? ` Ostatnia znana cena ${formatPLN(Number(x.price))}${read}.` : ''}` });
    }
    const better = manualIds.has(x.offer_id) ? undefined : suggested(x);
    const settled = x.margin_pct != null && costChangeSettled(low(Number(x.sale_gross), Number(x.margin_pct), Number(x.profit_net)), Number(x.sale_gross), better);
    if (!settled && sale !== UNAVAILABLE_PRICE && x.price != null && x.prev_price != null && x.price_changed_at && Date.parse(x.price_changed_at) >= Date.parse(since)) {
      alerts.push({ ...base, id: `price:${x.offer_id}`, type: 'amazon_price', version: x.price_changed_at, at: x.price_changed_at,
        // Decyzję o propozycji pokazuje alert o marży, a o cenie ustawionej w Allegro alert manual_price.
        price: { offerRowId: x.offer_id, proposal: null, suggested: better },
        message: `Koszt zakupu z ${formatPLN(Number(x.prev_price))} na ${formatPLN(Number(x.price))}${read}. Cena Allegro ${x.sale_gross != null ? formatPLN(Number(x.sale_gross)) : '—'}, marża ${x.margin_pct != null ? `${Number(x.margin_pct).toFixed(2)}%` : 'brak danych'}.` });
    }
    const p = latest.get(x.offer_id);
    // O cenę ustawioną w Allegro pytamy osobnym alertem (niżej), bez propozycji poprawki.
    if (!manualIds.has(x.offer_id) && x.margin_pct != null && x.price_read_at && low(Number(x.sale_gross), Number(x.margin_pct), Number(x.profit_net))) {
      const loss = Number(x.profit_net) < 0 ? ` Przewidywana strata ${formatPLN(-Number(x.profit_net))} na sztuce.` : '';
      alerts.push({ ...base, id: `omargin:${x.offer_id}`, type: 'low_margin', version: `${x.price_changed_at}|${x.price}|${x.sale_gross}`, at: p?.created_at ?? x.price_read_at, price: action(x.offer_id),
        message: `Koszt Amazon ${formatPLN(Number(x.price))}, cena Allegro ${formatPLN(Number(x.sale_gross))}: marża ${formatPct(Number(x.margin_pct))}, zarobek ${formatPLN(Number(x.profit_net))} — wymagane ${requiredMargin(Number(x.sale_gross), thresholds)}% i min. ${formatPLN(minProfitNet)}.${loss}`
          + (x.suggested_price != null ? ` Sugerowana cena: ${formatPLN(Number(x.suggested_price))}.` : x.below_threshold ? ' Nie znaleziono ceny spełniającej próg.' : '')
          + (p?.status === 'uncertain' ? ' Wynik ostatniej zmiany ceny jest nieznany — otwórz „Sprawdź i zmień cenę”, żeby go sprawdzić.' : '')
          + (p?.error && p.status === 'open' ? ` Ostatnia próba: ${p.error}.` : '')
          + (o.draft_id ? '' : ' Stara oferta spoza Wystawiarki: zmiana wymaga osobnej zgody.') });
    }
  }
  const priceRow = new Map(prices.map((x) => [x.offer_id as string, x]));
  for (const o of manual) {
    if (o.status === 'DELETED' || o.status === 'ENDED' || o.price_gross == null) continue;
    const price = Number(o.price_gross);
    const x = priceRow.get(o.id);
    if (x?.error === UNAVAILABLE) continue; // pyta o nią alert o niedostępności
    // Marża tylko z wyliczenia dla tej ceny; po zmianie w Allegro synchronizacja przelicza ją na nowo.
    const calc = x?.margin_pct != null && x.price != null && Math.abs(Number(x.sale_gross) - price) < 0.005 ? x : null;
    const below = !!calc && low(price, Number(calc.margin_pct), Number(calc.profit_net));
    if (!asksAboutManualPrice(o, x?.price ?? null, below)) continue;
    const from = o.price_manual_from != null ? Number(o.price_manual_from) : null;
    const better = calc ? suggested(calc) : undefined;
    // Stara oferta, która ma już najniższą dobrą cenę: nie ma o co pytać.
    if (from == null && !below && better == null) continue;
    alerts.push({ id: `manual:${o.id}`, type: 'manual_price', title: o.title || o.allegro_offer_id, offerId: o.allegro_offer_id, draftId: o.draft_id, at: o.price_manual_kept_at && x?.price_changed_at ? x.price_changed_at : o.price_manual_at!,
      version: `${o.price_manual_at}|${below ? x?.price : ''}`, price: { ...action(o.id), keep: price, suggested: better },
      message: (from != null ? `W Allegro zmieniono cenę z ${formatPLN(from)} na ${formatPLN(price)}, poza Wystawiarką.` : `Cenę ${formatPLN(price)} ustawiono w Allegro, poza Wystawiarką.`)
        + ' Wystawiarka jej nie poprawia.'
        + (calc ? ` Przy koszcie Amazon ${formatPLN(Number(calc.price))} marża wynosi ${formatPct(Number(calc.margin_pct))}, zarobek ${formatPLN(Number(calc.profit_net))}` : '')
        + (calc && below ? ` — poniżej progu (wymagane ${requiredMargin(price, thresholds)}% i min. ${formatPLN(minProfitNet)}).` : calc ? '.' : '')
        + (better != null ? ` Najniższa cena spełniająca próg: ${formatPLN(better)}.` : '')
        + ' Zostawić cenę z Allegro?' });
  }
  for (const p of proposals) {
    if (p.status !== 'confirmed' || !p.decided_at) continue;
    const o = p.offers as unknown as { title: string | null; allegro_offer_id: string; draft_id: string | null } | null;
    const who = p.profiles as unknown as { full_name: string | null; email: string | null } | null;
    alerts.push({ id: `pp:${p.id}`, type: 'price_changed', title: o?.title || o?.allegro_offer_id || 'Oferta', at: p.decided_at, offerId: o?.allegro_offer_id ?? null, draftId: o?.draft_id ?? null,
      message: `Cena z ${formatPLN(Number(p.current_price))} na ${formatPLN(Number(p.final_price))}, potwierdzone przez Allegro. Decyzja: ${who?.full_name || who?.email || '—'}.` });
  }
  const offerTitle = new Map(prices.map((x) => {
    const o = (Array.isArray(x.offers) ? x.offers[0] : x.offers) as { title: string | null; allegro_offer_id: string } | null;
    return [o?.allegro_offer_id, o?.title];
  }));
  for (const o of ops) {
    const req = o.request as { from?: string | null; manual?: boolean; delivery?: { handlingTime?: string } } | null;
    const change = `z ${handlingLabel(req?.from)} na ${handlingLabel(req?.delivery?.handlingTime)}`;
    const base = { title: o.draft_id ? title(o.draft_id) : offerTitle.get(o.allegro_offer_id) || o.allegro_offer_id, offerId: o.allegro_offer_id, draftId: o.draft_id, at: o.created_at };
    if (o.status === 'confirmed') alerts.push({ ...base, id: `op:${o.id}`, type: 'handling_changed', message: `Czas wysyłki w Allegro zmieniony ${change} (${req?.manual ? 'wybrany ręcznie' : 'termin dostawy ze sklepu'}).` });
    else if (o.status === 'failed') alerts.push({ ...base, id: `op:${o.id}`, type: 'handling_failed', message: `Nie udało się zmienić czasu wysyłki ${change}: ${o.error ?? 'błąd Allegro'}` });
  }
  return withReads(alerts, reads);
}
