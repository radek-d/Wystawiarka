import 'server-only';
// Rejestr ofert konta z danymi kalkulacji ze szkicu (kategoria, koszt Amazon, prowizja, marża) — wspólny dla pulpitu i /offers.
import { supabaseServer } from '@/lib/supabase';
import { pricingSettings, type CalculationSnapshot } from '@/lib/pricingServer';
import { meetsThreshold } from '@/lib/pricingCalculator';

export type OfferRow = {
  id: string; allegroOfferId: string; title: string; status: string | null; priceGross: number | null;
  amazonUrl: string | null; draftId: string | null; updatedAt: string; imageUrl: string | null;
  category: string | null; topCategory: string | null;
  purchaseGross: number | null; commissionPct: number | null; marginPct: number | null; belowThreshold: boolean;
};

type Draft = { category_name: string | null; category_path: string | null; purchase_gross: number | null; calculation: CalculationSnapshot | null };

/**
 * Oferty konta (bez archiwum). Wyszukiwanie i status filtrujemy w bazie, bo po imporcie konto ma dziesiątki tysięcy ofert;
 * zwracamy najwyżej `limit` wierszy i łączną liczbę pasujących.
 */
export async function loadOffers(accountId: string, f: Pick<OfferFilter, 'q' | 'status' | 'limit'> & { own?: boolean } = {}, limit = 1000): Promise<OfferRow[] & { total?: number }> {
  const sb = await supabaseServer();
  let query = sb.from('offers')
    .select('id, allegro_offer_id, title, status, price_gross, amazon_url, draft_id, updated_at, image_url, drafts!offers_draft_id_fkey(category_name, category_path, purchase_gross, calculation)', { count: 'exact' })
    .eq('allegro_account_id', accountId).is('archived_at', null);
  const q = f.q?.trim().slice(0, 120).replace(/[%_,()*"\\]/g, ' ').trim();
  if (q) query = query.or(`title.ilike.%${q}%,allegro_offer_id.eq.${q.replace(/\D/g, '') || '0'}`);
  // own: tylko oferty utworzone przez Wystawiarkę (pulpit). Bez wyszukiwania rejestr pokazuje 10 najnowszych ofert konta.
  else if (f.own) query = query.not('draft_id', 'is', null);
  const newest = !q && !f.own;
  if (f.status) query = query.eq('status', f.status);
  const [{ data, count }, { thresholds }] = await Promise.all([
    (newest ? query.order('offer_no', { ascending: false, nullsFirst: false }).limit(pickLimit(f.limit, 10))
      : query.order('updated_at', { ascending: false }).limit(pickLimit(f.limit, limit))),
    pricingSettings(),
  ]);
  const rows: OfferRow[] & { total?: number } = (data ?? []).map((o) => {
    const d = o.drafts as unknown as Draft | null;
    const calc = d?.calculation?.result;
    const price = o.price_gross != null ? Number(o.price_gross) : null;
    // Migawka ze szkicu dotyczy ceny z chwili zapisu; po zmianie ceny w Allegro jej marża już nie obowiązuje („Brak danych”).
    const snapshotPrice = d?.calculation?.input?.saleGross;
    const margin = price != null && snapshotPrice != null && Math.abs(snapshotPrice - price) < 0.005 ? calc?.marginPct ?? null : null;
    return {
      id: o.id, allegroOfferId: o.allegro_offer_id, title: o.title ?? o.allegro_offer_id, status: o.status, priceGross: price,
      amazonUrl: o.amazon_url, draftId: o.draft_id, updatedAt: o.updated_at, imageUrl: o.image_url,
      category: d?.category_name ?? null, topCategory: d?.category_path?.split(' › ')[0] ?? d?.category_name ?? null,
      purchaseGross: d?.purchase_gross != null ? Number(d.purchase_gross) : null,
      commissionPct: calc?.commissionPct ?? null, marginPct: margin,
      // Marża tylko gdy migawka dotyczy aktualnej ceny; próg według jej przedziału i minimalny zarobek 10 zł.
      belowThreshold: margin != null && calc != null && price != null && !meetsThreshold(price, calc, thresholds),
    };
  });
  rows.total = count ?? rows.length;
  return rows;
}

export type OfferFilter = { q?: string; cat?: string; status?: string; sort?: string; limit?: string };

/** Dozwolone liczby wyświetlanych ofert w rejestrze. */
export const OFFER_LIMITS = [10, 25, 50, 100, 250] as const;
const pickLimit = (v: string | undefined, fallback: number) => (OFFER_LIMITS as readonly number[]).includes(Number(v)) ? Number(v) : fallback;

export function filterOffers(rows: OfferRow[], f: OfferFilter) {
  const q = f.q?.trim().toLowerCase();
  const out = rows.filter((r) =>
    (!q || r.title.toLowerCase().includes(q) || r.allegroOfferId.includes(q)) &&
    (!f.cat || r.topCategory === f.cat) &&
    (!f.status || r.status === f.status));
  const by = {
    margin: (a: OfferRow, b: OfferRow) => (a.marginPct ?? Infinity) - (b.marginPct ?? Infinity),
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
