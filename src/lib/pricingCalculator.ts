// Silnik kalkulatora cen i marży (CLAUDE.md sekcja 7, decyzje D1–D3).
// Czysta logika: bez zależności od UI, bazy i API. Jeden silnik dla wycen i rozliczeń.

export const VAT_RATE = 0.23;
export const VAT_DIVISOR = 1 + VAT_RATE;
/** „Stała dochodowego” z arkusza. */
export const INCOME_FACTOR = 0.88;

export type CalcInput = {
  /** Cena sprzedaży brutto (PLN). */
  saleGross: number;
  /** Koszt zakupu brutto (PLN, VAT 23% — D6). */
  purchaseGross: number;
  /** Prowizja Allegro brutto (PLN). */
  commissionGross: number;
  /** Opłata za dostawę po stronie sprzedawcy brutto (D3: domyślnie 0 zł, wariant „Bez kuriera”). */
  deliveryFeeGross?: number;
};

export type CalcResult = {
  saleNet: number;
  purchaseNet: number;
  commissionNet: number;
  deliveryFeeNet: number;
  vatSale: number;
  vatPurchase: number;
  vatCommission: number;
  vatDeliveryFee: number;
  /** VAT końcowy = VAT sprzedaży − VAT zakupu − VAT prowizji (− VAT dostawy). */
  vatFinal: number;
  /** Zarobek przed podatkiem (wariant bez kuriera). */
  profitBeforeTax: number;
  /** Zarobek na czysto: ×0,88 tylko przy zysku (D2). */
  profitNet: number;
  /** Marża w % (pełna precyzja) lub null przy sprzedaży za 0 zł. */
  marginPct: number | null;
  /** Prowizja jako % ceny sprzedaży brutto. */
  commissionPct: number | null;
  deliveryFeeGross: number;
};

const net = (gross: number) => gross / VAT_DIVISOR;

/** Formuła odtworzona 1:1 z arkusza (D1), z wyjątkiem D2 (bez 0,88 przy stracie). */
export function calculate(input: CalcInput): CalcResult {
  const { saleGross, purchaseGross, commissionGross } = input;
  const deliveryFeeGross = input.deliveryFeeGross ?? 0;
  for (const [k, v] of Object.entries({ saleGross, purchaseGross, commissionGross, deliveryFeeGross })) {
    if (!Number.isFinite(v) || v < 0) throw new RangeError(`Nieprawidłowa kwota: ${k}=${v}`);
  }

  const saleNet = net(saleGross);
  const purchaseNet = net(purchaseGross);
  const commissionNet = net(commissionGross);
  const deliveryFeeNet = net(deliveryFeeGross);
  const vatSale = saleGross - saleNet;
  const vatPurchase = purchaseGross - purchaseNet;
  const vatCommission = commissionGross - commissionNet;
  const vatDeliveryFee = deliveryFeeGross - deliveryFeeNet;
  const vatFinal = vatSale - vatPurchase - vatCommission - vatDeliveryFee;
  const profitBeforeTax = saleNet - purchaseNet - commissionNet - deliveryFeeNet - vatFinal;
  const profitNet = profitBeforeTax > 0 ? profitBeforeTax * INCOME_FACTOR : profitBeforeTax;
  const marginPct = saleGross > 0 ? (profitNet / saleGross) * 100 : null;
  const commissionPct = saleGross > 0 ? (commissionGross / saleGross) * 100 : null;

  return {
    saleNet, purchaseNet, commissionNet, deliveryFeeNet,
    vatSale, vatPurchase, vatCommission, vatDeliveryFee, vatFinal,
    profitBeforeTax, profitNet, marginPct, commissionPct, deliveryFeeGross,
  };
}

// ---------- Progi marży ----------

export type MarginThreshold = { fromGross: number; minMarginPct: number };

/** Domyślne progi (sekcja 7): 20% do 499,99 zł, 15% do 999,99 zł, 10% od 1000 zł. */
export const DEFAULT_THRESHOLDS: MarginThreshold[] = [
  { fromGross: 0, minMarginPct: 20 },
  { fromGross: 500, minMarginPct: 15 },
  { fromGross: 1000, minMarginPct: 10 },
];

export function requiredMargin(priceGross: number, thresholds = DEFAULT_THRESHOLDS): number {
  if (!thresholds.length) return DEFAULT_THRESHOLDS[0].minMarginPct;
  const sorted = thresholds === DEFAULT_THRESHOLDS
    ? thresholds
    : [...thresholds].sort((a, b) => a.fromGross - b.fromGross);
  let req = sorted[0].minMarginPct;
  for (const t of sorted) {
    if (priceGross >= t.fromGross) req = t.minMarginPct;
  }
  return req;
}

// ---------- Prowizja ----------

/**
 * Reguła prowizji (kontrolna/rezerwowa wg załącznika nr 4, art. 8; podstawowa jest z API — D4).
 * Stawka może zależeć od przedziału ceny. Minimum 0,49 zł brutto, zaokrąglenie w górę do 0,01 zł.
 */
export type CommissionRule = {
  tiers: { fromGross: number; ratePct: number; fixedGross?: number; maxGross?: number }[];
  minGross?: number;
};

export const roundUpCents = (x: number) => Math.ceil(x * 100 - 1e-7) / 100;

export function commissionFor(priceGross: number, rule: CommissionRule): number {
  const tiers = [...rule.tiers].sort((a, b) => a.fromGross - b.fromGross);
  const tier = tiers.filter((t) => priceGross >= t.fromGross).at(-1) ?? tiers[0];
  let fee = (priceGross * tier.ratePct) / 100 + (tier.fixedGross ?? 0);
  if (tier.maxGross !== undefined) fee = Math.min(fee, tier.maxGross);
  fee = Math.max(fee, rule.minGross ?? 0.49);
  return roundUpCents(fee);
}

// ---------- Sugerowana cena ,99 ----------

export type SuggestInput = {
  purchaseGross: number;
  /** Prowizja brutto dla danej ceny; null = brak wyceny. */
  commissionAt: (priceGross: number) => number | null;
  deliveryFeeGross?: number;
  thresholds?: MarginThreshold[];
  maxPrice?: number;
};

export type Suggestion =
  | { ok: true; priceGross: number; commissionGross: number; result: CalcResult; requiredMarginPct: number }
  | { ok: false; reason: 'NO_COMMISSION' | 'NOT_FOUND' };

/** Domyślny minimalny zarobek na czysto na sztuce (decyzja szefostwa 2026-12-10); bieżąca wartość jest w ustawieniach cen. */
export const MIN_PROFIT_NET = 10;

/** Zgodność z progiem: rzeczywista marża (pełna precyzja) ≥ próg dla przedziału tej ceny i zarobek na czysto ≥ minimum. */
export function meetsThreshold(priceGross: number, result: Pick<CalcResult, 'marginPct' | 'profitNet'>, thresholds = DEFAULT_THRESHOLDS, minProfitNet = MIN_PROFIT_NET) {
  return result.marginPct !== null && result.marginPct >= requiredMargin(priceGross, thresholds) - 1e-9
    && result.profitNet >= minProfitNet - 1e-9;
}

/**
 * Najniższa cena z końcówką ,99 spełniająca próg własnego przedziału i minimalny zarobek na czysto.
 * Sprawdza każdą kandydatkę po kolei, więc granice przedziałów marży i prowizji są uwzględnione.
 */
export function suggestPrice(input: SuggestInput): Suggestion {
  const thresholds = input.thresholds ?? DEFAULT_THRESHOLDS;
  const max = input.maxPrice ?? 200_000;
  const start = Math.max(0, Math.floor(input.purchaseGross));
  for (let whole = start; whole + 0.99 <= max; whole++) {
    const price = Math.round((whole + 0.99) * 100) / 100;
    const commission = input.commissionAt(price);
    if (commission === null) return { ok: false, reason: 'NO_COMMISSION' };
    const result = calculate({
      saleGross: price,
      purchaseGross: input.purchaseGross,
      commissionGross: commission,
      deliveryFeeGross: input.deliveryFeeGross,
    });
    if (meetsThreshold(price, result, thresholds)) {
      return { ok: true, priceGross: price, commissionGross: commission, result, requiredMarginPct: requiredMargin(price, thresholds) };
    }
  }
  return { ok: false, reason: 'NOT_FOUND' };
}

const PLN_FORMAT = new Intl.NumberFormat('pl-PL', { style: 'currency', currency: 'PLN' });

/** Prezentacja: dwa miejsca po przecinku, format polski. */
export const formatPLN = (x: number) => PLN_FORMAT.format(x);
export const formatPct = (x: number | null) =>
  x === null ? 'Brak podstawy' : `${x.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
