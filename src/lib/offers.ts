import 'server-only';
// Rejestr ofert konta z danymi kalkulacji ze szkicu (kategoria, koszt Amazon, prowizja, marża) — wspólny dla pulpitu i /offers.
import { supabaseServer } from '@/lib/supabase';
import { pricingSettings, type CalculationSnapshot } from '@/lib/pricingServer';
import { requiredMargin } from '@/lib/pricingCalculator';

export type OfferRow = {
  id: string; allegroOfferId: string; title: string; status: string | null; priceGross: number | null;
  amazonUrl: string | null; draftId: string | null; updatedAt: string;
  category: string | null; topCategory: string | null;
  purchaseGross: number | null; commissionPct: number | null; marginPct: number | null; belowThreshold: boolean;
};

type Draft = { category_name: string | null; category_path: string | null; purchase_gross: number | null; calculation: CalculationSnapshot | null };

export async function loadOffers(accountId: string): Promise<OfferRow[]> {
  const sb = await supabaseServer();
  const [{ data }, { thresholds }] = await Promise.all([
    sb.from('offers')
      .select('id, allegro_offer_id, title, status, price_gross, amazon_url, draft_id, updated_at, drafts!offers_draft_id_fkey(category_name, category_path, purchase_gross, calculation)')
      .eq('allegro_account_id', accountId).is('archived_at', null).order('updated_at', { ascending: false }).limit(1000),
    pricingSettings(),
  ]);
  return (data ?? []).map((o) => {
    const d = o.drafts as unknown as Draft | null;
    const calc = d?.calculation?.result;
    const price = o.price_gross != null ? Number(o.price_gross) : null;
    const margin = calc?.marginPct ?? null;
    return {
      id: o.id, allegroOfferId: o.allegro_offer_id, title: o.title ?? o.allegro_offer_id, status: o.status, priceGross: price,
      amazonUrl: o.amazon_url, draftId: o.draft_id, updatedAt: o.updated_at,
      category: d?.category_name ?? null, topCategory: d?.category_path?.split(' › ')[0] ?? d?.category_name ?? null,
      purchaseGross: d?.purchase_gross != null ? Number(d.purchase_gross) : null,
      commissionPct: calc?.commissionPct ?? null, marginPct: margin,
      // Marża liczona dla ceny ze szkicu; próg według przedziału aktualnej ceny oferty.
      belowThreshold: margin != null && price != null && margin < requiredMargin(price, thresholds),
    };
  });
}

export type OfferFilter = { q?: string; cat?: string; status?: string; sort?: string };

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
