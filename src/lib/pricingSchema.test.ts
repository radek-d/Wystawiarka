import { describe, expect, it } from 'vitest';
import { lowestPrice99 } from './priceSearch';
import { calculate, DEFAULT_THRESHOLDS, meetsThreshold } from './pricingCalculator';
import { parseDecimal, PricingInput, warsawMonth } from './pricingSchema';

const ok = { thresholds: DEFAULT_THRESHOLDS, minProfitNet: 10, deliveryFeeGross: 0 };

describe('ustawienia cen', () => {
  it('przyjmuje domyślne progi, odrzuca przerwę od zera, zły porządek i brak liczby', () => {
    expect(PricingInput.safeParse(ok).success).toBe(true);
    expect(PricingInput.safeParse({ ...ok, thresholds: [{ fromGross: 5, minMarginPct: 20 }] }).success).toBe(false);
    expect(PricingInput.safeParse({ ...ok, thresholds: [{ fromGross: 0, minMarginPct: 20 }, { fromGross: 0, minMarginPct: 10 }] }).success).toBe(false);
    expect(PricingInput.safeParse({ ...ok, minProfitNet: parseDecimal('') }).success).toBe(false);
    expect(parseDecimal('1 234,50')).toBe(1234.5);
  });

  it('miesiąc liczony w czasie polskim', () => {
    expect(warsawMonth(new Date('2026-12-31T23:30:00Z'))).toBe('2027-01-01');
  });

  it('minimalny zarobek z ustawień zmienia ocenę i sugerowaną cenę', async () => {
    const r = calculate({ saleGross: 60, purchaseGross: 20, commissionGross: 6, deliveryFeeGross: 0 });
    expect(meetsThreshold(60, r, DEFAULT_THRESHOLDS, 10)).toBe(true);
    expect(meetsThreshold(60, r, DEFAULT_THRESHOLDS, 100)).toBe(false);
    const at = (minProfitNet: number) => lowestPrice99({ purchaseGross: 20, commissionAt: async (p) => p * 0.1, thresholds: DEFAULT_THRESHOLDS, minProfitNet });
    expect((await at(30))!.priceGross).toBeGreaterThan((await at(10))!.priceGross);
    expect((await at(30))!.result.profitNet).toBeGreaterThanOrEqual(30);
  });
});
