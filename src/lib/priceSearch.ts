// Najniższa cena X,99 spełniająca próg marży i minimalny zarobek, gdy prowizję dla każdej ceny podaje Allegro (zapytanie sieciowe).
// Czysta logika (bez aliasów), testowana w priceSearch.test.ts.
import { calculate, meetsThreshold, requiredMargin, type CalcResult, type MarginThreshold } from './pricingCalculator';

export type AsyncSuggestInput = {
  purchaseGross: number;
  /** Prowizja brutto dla ceny (np. podgląd Allegro). */
  commissionAt: (priceGross: number) => Promise<number>;
  deliveryFeeGross?: number;
  thresholds: MarginThreshold[];
  minProfitNet?: number;
};

export type AsyncSuggestion = { priceGross: number; commissionGross: number; result: CalcResult; requiredMarginPct: number };

const price99 = (n: number) => Math.round((n + 0.99) * 100) / 100;

/**
 * Szukamy w przedziałach progów marży od najniższego. Na odcinku, gdzie prowizja jest liniowa (stawka + kwota stała),
 * marża i zarobek rosną z ceną, więc wystarcza szukanie binarne. Skok prowizji (np. wyższa stawka od 100 zł) wykrywamy
 * jako brak liniowości w trzech punktach odcinka i dzielimy go na połowy — niższa połowa ma pierwszeństwo.
 * shortcut: dwa skoki znoszące się w trzech badanych punktach nie zostaną wykryte; wtedy wynik może nie być najniższy.
 */
export async function lowestPrice99(input: AsyncSuggestInput): Promise<AsyncSuggestion | null> {
  const { purchaseGross, commissionAt, thresholds } = input;
  const deliveryFeeGross = input.deliveryFeeGross ?? 0;
  const ok = async (n: number) => {
    const p = price99(n);
    const commissionGross = await commissionAt(p);
    const result = calculate({ saleGross: p, purchaseGross, commissionGross, deliveryFeeGross });
    return meetsThreshold(p, result, thresholds, input.minProfitNet) ? { priceGross: p, commissionGross, result, requiredMarginPct: requiredMargin(p, thresholds) } : null;
  };
  const linear = async (a: number, b: number) => {
    if (b - a < 2) return true;
    const m = Math.floor((a + b) / 2);
    const [ca, cm, cb] = await Promise.all([a, m, b].map((n) => commissionAt(price99(n))));
    return Math.abs(ca + ((cb - ca) * (m - a)) / (b - a) - cm) <= 0.02;
  };
  const lowest = async (a: number, b: number): Promise<number | null> => {
    if (a > b) return null;
    if (!(await linear(a, b))) {
      const m = Math.floor((a + b) / 2);
      return (await lowest(a, m)) ?? lowest(m + 1, b);
    }
    if (!(await ok(b))) return null;
    let lo = a, hi = b;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (await ok(mid)) hi = mid; else lo = mid + 1;
    }
    return lo;
  };

  const brackets = [...thresholds].sort((a, b) => a.fromGross - b.fromGross);
  for (let i = 0; i < brackets.length; i++) {
    const from = Math.max(Math.floor(brackets[i].fromGross), Math.floor(purchaseGross));
    const to = i + 1 < brackets.length ? Math.floor(brackets[i + 1].fromGross) - 1 : Math.max(from, Math.floor(purchaseGross * 5) + 100);
    if (price99(to) < brackets[i].fromGross || from > to) continue;
    const n = await lowest(from, to);
    if (n !== null) return ok(n);
  }
  return null;
}
