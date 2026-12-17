import 'server-only';
import { after } from 'next/server';
// Rejestr ofert konta z danymi kalkulacji ze szkicu (kategoria, koszt Amazon, prowizja, marża) — wspólny dla pulpitu i /offers.
import { supabaseAdmin, supabaseServer } from '@/lib/supabase';
import { allegro, category as allegroCategory } from '@/lib/allegroClient';
import { refreshSoldCounts, SOLD_REFRESH_MS } from '@/lib/allegroImport';
import { pricingSettings, type CalculationSnapshot } from '@/lib/pricingServer';
import { meetsThreshold } from '@/lib/pricingCalculator';
import { offerSearch } from '@/lib/offerSearch';

export type OfferRow = {
  id: string; allegroOfferId: string; title: string; status: string | null; priceGross: number | null;
  amazonUrl: string | null; draftId: string | null; updatedAt: string; imageUrl: string | null;
  category: string | null; topCategory: string | null;
  purchaseGross: number | null; commissionPct: number | null; marginPct: number | null; belowThreshold: boolean;
  /** Czas wysyłki w Allegro (PT24H…) i termin dostawy z amazon.pl (tylko oferty z Wystawiarki). */
  handlingTime: string | null; deliveryDate: string | null; deliveryReadAt: string | null; deliveryMissing: boolean;
  /** Czas ostatniego odczytu ceny Amazon (odświeżanie przez wtyczkę) lub null, gdy koszt pochodzi ze szkicu. */
  purchaseReadAt: string | null;
  /** Sztuki sprzedane w ostatnich 30 dniach według Allegro. */
  sold30d: number;
};

type AmazonRead = { price: number | null; price_read_at: string | null; delivery_date: string | null; sale_gross: number | null; margin_pct: number | null;
  profit_net: number | null; error: string | null };
type Delivery = { delivery_date: string | null; read_at: string | null; error: string | null };
type Draft = { category_name: string | null; category_path: string | null; purchase_gross: number | null; calculation: CalculationSnapshot | null;
  draft_delivery: Delivery | Delivery[] | null };

/**
 * Oferty konta (bez archiwum). Wyszukiwanie, status i sortowanie robi baza, bo po imporcie konto ma dziesiątki tysięcy ofert;
 * zwracamy najwyżej `limit` wierszy i łączną liczbę pasujących.
 */
export async function loadOffers(accountId: string, f: Pick<OfferFilter, 'q' | 'status' | 'limit' | 'sort'> & { own?: boolean } = {}, limit = 1000): Promise<OfferRow[] & { total?: number }> {
  const sb = await supabaseServer();
  let query = sb.from('offers')
    .select('id, allegro_offer_id, title, status, price_gross, amazon_url, draft_id, category_id, updated_at, image_url, sold_30d, handling_time, handling_read_at, drafts!offers_draft_id_fkey(category_name, category_path, purchase_gross, calculation, draft_delivery(delivery_date, read_at, error)), offer_amazon(price, price_read_at, delivery_date, sale_gross, margin_pct, profit_net, error)', { count: 'exact' })
    .eq('allegro_account_id', accountId).is('archived_at', null);
  const q = offerSearch(f.q);
  if (q) query = query.or(q);
  // own (pulpit): oferty z Wystawiarki i stare oferty z dopisanym linkiem do produktu. Bez wyszukiwania rejestr pokazuje 10 najnowszych ofert konta.
  else if (f.own) query = query.or('draft_id.not.is.null,amazon_url.not.is.null');
  // Marżę da się policzyć tylko dla ofert ze szkicem albo linkiem Amazon, więc sortujemy je wszystkie, a nie wczytane 10 wierszy.
  const byMargin = f.sort === 'margin';
  if (byMargin) query = query.or('draft_id.not.is.null,amazon_url.not.is.null');
  const shown = f.own ? limit : pickLimit(f.limit, q ? 50 : 10);
  if (f.status) query = query.eq('status', f.status);
  const [{ data, count }, { thresholds, minProfitNet }] = await Promise.all([
    (f.sort === 'sold' ? query.order('sold_30d', { ascending: false }).order('offer_no', { ascending: false })
      : f.sort === 'name' ? query.order('title').order('offer_no', { ascending: false })
      : q || f.own || byMargin ? query.order('updated_at', { ascending: false })
      : query.order('offer_no', { ascending: false, nullsFirst: false })).limit(byMargin ? limit : shown),
    pricingSettings(),
  ]);
  // Próg liczymy na bieżąco, żeby zmiana ustawień cen działała od razu, bez czekania na kolejny odczyt Amazon.
  const below = (price: number, marginPct: number | null, profitNet: number) => !meetsThreshold(price, { marginPct, profitNet }, thresholds, minProfitNet);
  const rows: OfferRow[] & { total?: number } = (data ?? []).map((o) => {
    const d = o.drafts as unknown as Draft | null;
    const del = Array.isArray(d?.draft_delivery) ? d.draft_delivery[0] : d?.draft_delivery;
    const calc = d?.calculation?.result;
    const price = o.price_gross != null ? Number(o.price_gross) : null;
    // Migawka ze szkicu dotyczy ceny z chwili zapisu; po zmianie ceny w Allegro jej marża już nie obowiązuje („Brak danych”).
    const snapshotPrice = d?.calculation?.input?.saleGross;
    const snapMargin = price != null && snapshotPrice != null && Math.abs(snapshotPrice - price) < 0.005 ? calc?.marginPct ?? null : null;
    // Nowszy odczyt ceny z amazon.pl (także dla starych ofert) ma pierwszeństwo przed kosztem ze szkicu, o ile liczono go dla obecnej ceny Allegro.
    const a = (Array.isArray(o.offer_amazon) ? o.offer_amazon[0] : o.offer_amazon) as AmazonRead | null;
    const aFresh = a?.margin_pct != null && price != null && a.sale_gross != null && Math.abs(Number(a.sale_gross) - price) < 0.005;
    const margin = aFresh ? Number(a!.margin_pct) : snapMargin;
    return {
      id: o.id, allegroOfferId: o.allegro_offer_id, title: o.title ?? o.allegro_offer_id, status: o.status, priceGross: price,
      amazonUrl: o.amazon_url, draftId: o.draft_id, updatedAt: o.updated_at, imageUrl: o.image_url,
      category: d?.category_name ?? null, topCategory: d?.category_path?.split(' › ')[0] ?? d?.category_name ?? null,
      purchaseGross: a?.price != null ? Number(a.price) : d?.purchase_gross != null ? Number(d.purchase_gross) : null,
      purchaseReadAt: a?.price != null ? a.price_read_at : null, sold30d: o.sold_30d,
      commissionPct: calc?.commissionPct ?? null, marginPct: margin,
      // Marża tylko gdy migawka dotyczy aktualnej ceny; próg według jej przedziału i minimalny zarobek z ustawień cen.
      belowThreshold: aFresh ? below(price!, Number(a!.margin_pct), Number(a!.profit_net)) : margin != null && calc != null && price != null && below(price, calc.marginPct, calc.profitNet),
      handlingTime: o.handling_time, deliveryDate: del?.delivery_date ?? a?.delivery_date ?? null, deliveryReadAt: del?.read_at ?? a?.price_read_at ?? null,
      deliveryMissing: del ? !del.delivery_date && !!del.error : !!a && !a.delivery_date && !!a.error,
    };
  });
  // Stare oferty nie mają szkicu z kategorią: nazwę bierzemy po numerze kategorii z zapamiętanych kategorii Allegro.
  const catIds = [...new Set((data ?? []).filter((o, i) => !rows[i].category && o.category_id).map((o) => o.category_id as string))];
  if (catIds.length) {
    const { data: cats } = await sb.from('allegro_categories').select('id, name, path').in('id', catIds);
    const byId = new Map((cats ?? []).map((c) => [c.id as string, c]));
    (data ?? []).forEach((o, i) => {
      const c = o.category_id ? byId.get(o.category_id) : undefined;
      if (c && !rows[i].category) Object.assign(rows[i], { category: c.name, topCategory: c.path.split(' › ')[0] });
    });
    const missing = catIds.filter((id) => !byId.has(id));
    if (missing.length) after(() => fillCategoryNames(accountId, missing));
  }
  // Odczyt z Allegro po wysłaniu strony: nie wstrzymuje ładowania rejestru (nowe wartości widać przy kolejnym wejściu).
  const stale = (data ?? []).filter((o) => !o.handling_read_at || Date.now() - Date.parse(o.handling_read_at) > 86_400_000).map((o) => o.id);
  if (stale.length) after(() => fillHandlingTimes(accountId, rows, stale));
  // shortcut: marża liczona w aplikacji, więc porównuje najwyżej 1000 ofert z Amazonem; przy większej liczbie przenieść ją do bazy.
  if (byMargin) rows.splice(0, rows.length, ...filterOffers(rows, { sort: 'margin' }).slice(0, shown));
  rows.total = count ?? rows.length;
  return rows;
}

/** Nazwy kategorii Allegro (tylko odczyt). shortcut: najwyżej 40 kategorii na wyświetlenie; resztę uzupełnią kolejne wejścia. */
async function fillCategoryNames(accountId: string, ids: string[]) {
  const admin = supabaseAdmin();
  const todo = ids.slice(0, 40);
  for (let i = 0; i < todo.length; i += 5) {
    const found = await Promise.all(todo.slice(i, i + 5).map((id) => allegroCategory(accountId, id).catch(() => null)));
    const rows = found.flatMap((c) => (c ? [{ id: c.id, name: c.name, path: c.path, fetched_at: new Date().toISOString() }] : []));
    if (rows.length) await admin.from('allegro_categories').upsert(rows);
  }
}

/**
 * Czas wysyłki nie przychodzi w liście ofert Allegro, więc dla widocznych wierszy czytamy go z oferty (tylko odczyt)
 * i zapamiętujemy na dobę. shortcut: najwyżej 25 ofert na wyświetlenie; przy dużych listach reszta uzupełni się przy kolejnych.
 */
async function fillHandlingTimes(accountId: string, rows: OfferRow[], staleIds: string[]) {
  const todo = rows.filter((r) => staleIds.includes(r.id) && r.status !== 'DELETED' && r.status !== 'ENDED').slice(0, 25);
  const admin = supabaseAdmin();
  for (let i = 0; i < todo.length; i += 5) {
    await Promise.all(todo.slice(i, i + 5).map(async (r) => {
      try {
        const { data } = await allegro<{ delivery?: { handlingTime?: string | null } }>(accountId, `/sale/product-offers/${encodeURIComponent(r.allegroOfferId)}`);
        r.handlingTime = data.delivery?.handlingTime ?? null;
        await admin.from('offers').update({ handling_time: r.handlingTime, handling_read_at: new Date().toISOString() }).eq('id', r.id);
      } catch {
        // Brak odczytu nie blokuje rejestru; spróbujemy przy następnym wyświetleniu.
      }
    }));
  }
}

/**
 * Czas odczytu sprzedaży z Allegro dla konta (dostęp do konta sprawdza wywołujący). Pierwszy odczyt wykonuje od razu,
 * starszy niż 6 godzin odświeża w tle po wysłaniu strony.
 */
export async function soldReadAt(accountId: string): Promise<string | null> {
  const { data } = await supabaseAdmin().from('allegro_sync_state').select('sold_read_at').eq('allegro_account_id', accountId).maybeSingle();
  const at = (data?.sold_read_at as string | null | undefined) ?? null;
  const refresh = () => refreshSoldCounts(accountId).then((r) => r.done).catch((e) => { console.error('refreshSoldCounts', e instanceof Error ? e.message : e); return false; });
  if (!at) return (await refresh()) ? new Date().toISOString() : null;
  if (Date.now() - Date.parse(at) > SOLD_REFRESH_MS) after(refresh);
  return at;
}

export type OfferFilter = { q?: string; cat?: string; status?: string; sort?: string; limit?: string };

/** Dozwolone liczby wyświetlanych ofert w rejestrze. */
export const OFFER_LIMITS = [10, 25, 50, 100, 250, 1000] as const;
const pickLimit = (v: string | undefined, fallback: number) => (OFFER_LIMITS as readonly number[]).includes(Number(v)) ? Number(v) : fallback;

export function filterOffers(rows: OfferRow[], f: OfferFilter) {
  const q = f.q?.trim().toLowerCase();
  const out = rows.filter((r) =>
    (!q || r.title.toLowerCase().includes(q) || r.allegroOfferId.includes(q)) &&
    (!f.cat || r.topCategory === f.cat) &&
    (!f.status || r.status === f.status));
  const by = {
    margin: (a: OfferRow, b: OfferRow) => (a.marginPct ?? Infinity) - (b.marginPct ?? Infinity),
    sold: (a: OfferRow, b: OfferRow) => b.sold30d - a.sold30d,
    name: (a: OfferRow, b: OfferRow) => a.title.localeCompare(b.title, 'pl'),
  }[f.sort ?? ''];
  return by ? out.sort(by) : out;
}

export function categoryMargins(rows: OfferRow[]) {
  const acc = new Map<string, { sum: number; n: number }>();
  for (const r of rows) {
    if (r.marginPct == null || !r.topCategory) continue;
    const a = acc.get(r.topCategory) ?? { sum: 0, n: 0 };
    a.sum += r.marginPct; a.n += 1; acc.set(r.topCategory, a);
  }
  return [...acc].map(([name, a]) => ({ name, avg: a.sum / a.n, n: a.n })).sort((a, b) => b.avg - a.avg);
}
