import { describe, expect, it } from 'vitest';
import {
  calculate, commissionFor, DEFAULT_THRESHOLDS, requiredMargin, suggestPrice, meetsThreshold, meetsExactly, stepDown99, MIN_PROFIT_NET, type CommissionRule,
} from './pricingCalculator';

const r2 = (x: number) => Math.round(x * 100) / 100;

describe('kalkulator — zgodność z CSV (D1)', () => {
  it('wiersze 3 i 5: zakup 300, sprzedaż 480, prowizja 91', () => {
    const r = calculate({ purchaseGross: 300, saleGross: 480, commissionGross: 91 });
    expect(r2(r.purchaseNet)).toBe(243.9);
    expect(r2(r.saleNet)).toBe(390.24);
    expect(r2(r.commissionNet)).toBe(73.98);
    expect(r2(r.vatPurchase)).toBe(56.1);
    expect(r2(r.vatSale)).toBe(89.76);
    expect(r2(r.vatCommission)).toBe(17.02);
    expect(r2(r.vatFinal)).toBe(16.64);
    expect(r2(r.profitBeforeTax)).toBe(55.72);
    expect(r2(r.profitNet)).toBe(49.03);
    expect(r2(r.marginPct!)).toBe(10.21);
  });

  it('wiersze 23 i 25: zakup 400, sprzedaż 600, prowizja 33', () => {
    const r = calculate({ purchaseGross: 400, saleGross: 600, commissionGross: 33 });
    expect(r2(r.purchaseNet)).toBe(325.2);
    expect(r2(r.saleNet)).toBe(487.8);
    expect(r2(r.commissionNet)).toBe(26.83);
    expect(r2(r.vatPurchase)).toBe(74.8);
    expect(r2(r.vatSale)).toBe(112.2);
    expect(r2(r.vatCommission)).toBe(6.17);
    expect(r2(r.vatFinal)).toBe(31.23);
    expect(r2(r.profitBeforeTax)).toBe(104.54);
    expect(r2(r.profitNet)).toBe(92);
    expect(r2(r.marginPct!)).toBe(15.33);
  });

  it('wiersze 11 i 8 (strata): bez 0,88 przy stracie — decyzja D2', () => {
    const r = calculate({ purchaseGross: 86, saleGross: 60, commissionGross: 13 });
    expect(r2(r.purchaseNet)).toBe(69.92);
    expect(r2(r.saleNet)).toBe(48.78);
    expect(r2(r.commissionNet)).toBe(10.57);
    expect(r2(r.vatPurchase)).toBe(16.08);
    expect(r2(r.vatSale)).toBe(11.22);
    expect(r2(r.vatCommission)).toBe(2.43);
    expect(r2(r.vatFinal)).toBe(-7.29);
    expect(r2(r.profitBeforeTax)).toBe(-24.41);
    // Arkusz: −21,48 zł i −35,81% (z 0,88). D2: zarobek na czysto = zarobek przed podatkiem.
    expect(r2(r.profitNet)).toBe(-24.41);
    expect(r2(r.marginPct!)).toBe(-40.69);
  });

  it('sprzedaż za 0 zł: brak podstawy marży', () => {
    expect(calculate({ purchaseGross: 10, saleGross: 0, commissionGross: 0 }).marginPct).toBeNull();
  });

  it('koszt dostawy domyślnie 0 zł (D3) i obniża wynik, gdy podany', () => {
    const base = calculate({ purchaseGross: 300, saleGross: 480, commissionGross: 91 });
    expect(base.deliveryFeeGross).toBe(0);
    const withFee = calculate({ purchaseGross: 300, saleGross: 480, commissionGross: 91, deliveryFeeGross: 5.99 });
    expect(withFee.profitNet).toBeLessThan(base.profitNet);
  });

  it('odrzuca ujemne i nieliczbowe kwoty', () => {
    expect(() => calculate({ purchaseGross: -1, saleGross: 10, commissionGross: 1 })).toThrow();
    expect(() => calculate({ purchaseGross: NaN, saleGross: 10, commissionGross: 1 })).toThrow();
  });
});

describe('progi marży', () => {
  it.each([
    [0, 20], [499.99, 20], [500, 15], [500.99, 15], [999.99, 15], [1000, 10], [1000.99, 10],
  ])('cena %d → próg %d%%', (price, req) => expect(requiredMargin(price)).toBe(req));

  it('pusta lista progów zwraca domyślny próg zamiast błędu', () => {
    expect(requiredMargin(100, [])).toBe(DEFAULT_THRESHOLDS[0].minMarginPct);
  });
});

describe('prowizja', () => {
  const rule: CommissionRule = { tiers: [{ fromGross: 0, ratePct: 10 }] };
  it('minimum 0,49 zł', () => expect(commissionFor(1, rule)).toBe(0.49));
  it('zaokrąglenie w górę do 0,01 zł', () => expect(commissionFor(10.01, rule)).toBe(1.01));
  it('przedziały stawek', () => {
    const tiered: CommissionRule = { tiers: [{ fromGross: 0, ratePct: 12 }, { fromGross: 1000, ratePct: 5, fixedGross: 70 }] };
    expect(commissionFor(999.99, tiered)).toBe(120);
    expect(commissionFor(1000.99, tiered)).toBe(120.05);
  });
});

describe('sugerowana cena ,99', () => {
  const rule: CommissionRule = { tiers: [{ fromGross: 0, ratePct: 10 }] };
  const commissionAt = (p: number) => commissionFor(p, rule);

  it('99,99 nie spełnia progu, 100,99 tak → proponujemy 99,99 (…0,99 o złotówkę w dół, decyzja 17.12.2026)', () => {
    const s = suggestPrice({ purchaseGross: 54, commissionAt });
    expect(s.ok && s.priceGross).toBe(99.99);
    // Proponowana cena nie jest potem „poniżej progu”, więc alert marży nie wraca w kółko.
    expect(s.ok && meetsThreshold(s.priceGross, s.result)).toBe(true);
    expect(s.ok && meetsExactly(s.priceGross, s.result)).toBe(false);
  });

  it('stepDown99: tylko …0,99, także na granicach 500 i 1000 zł', () => {
    expect([270.99, 271.99, 269.99, 500.99, 1000.99, 0.99].map((p) => stepDown99(p))).toEqual([269.99, 271.99, 269.99, 499.99, 999.99, 0.99]);
  });

  it('granica 500 zł: 499,99 wymaga 20%, 500,99 tylko 15%', () => {
    // 500,99 spełnia 15%, więc proponujemy 499,99 (decyzja 17.12.2026) i ta cena nie jest potem „poniżej progu”.
    const s = suggestPrice({ purchaseGross: 290, commissionAt });
    expect(s.ok && s.priceGross).toBe(499.99);
    expect(s.ok && meetsThreshold(s.priceGross, s.result)).toBe(true);
  });

  it('granica 1000 zł', () => {
    // Zakup 650: przy 15% potrzeba ≥ ~1035 zł (999,99 nie wystarcza), od 1000 zł wystarcza 10%.
    const s = suggestPrice({ purchaseGross: 650, commissionAt });
    expect(s.ok && s.priceGross).toBe(999.99);
    expect(s.ok && meetsThreshold(s.priceGross, s.result)).toBe(true);
  });

  it('własność: zawsze najniższa cena ,99 spełniająca próg', () => {
    for (let p = 1; p < 2000; p += 7.3) {
      const s = suggestPrice({ purchaseGross: p, commissionAt });
      expect(s.ok).toBe(true);
      if (!s.ok) continue;
      expect(Math.round((s.priceGross % 1) * 100)).toBe(99);
      expect(meetsThreshold(s.priceGross, s.result)).toBe(true);
      const prev = s.priceGross - 1;
      if (prev >= Math.floor(p)) {
        const r = calculate({ saleGross: prev, purchaseGross: p, commissionGross: commissionAt(prev) });
        expect(meetsThreshold(prev, r)).toBe(false);
      }
    }
  });

  it('brak reguły prowizji → brak wyceny', () => {
    expect(suggestPrice({ purchaseGross: 50, commissionAt: () => null })).toEqual({ ok: false, reason: 'NO_COMMISSION' });
  });
});

describe(`minimalny zarobek na czysto ${MIN_PROFIT_NET} zł`, () => {
  it('tania oferta z marżą powyżej 20%, ale zarobkiem poniżej 10 zł nie spełnia progu', () => {
    const r = calculate({ saleGross: 29.99, purchaseGross: 10, commissionGross: 3, deliveryFeeGross: 0 });
    expect(r.marginPct!).toBeGreaterThan(20);
    expect(r.profitNet).toBeLessThan(10);
    expect(meetsThreshold(29.99, r)).toBe(false);
  });

  it('sugerowana cena daje co najmniej 10 zł zarobku, a cena o 1 zł niższa już nie spełnia warunków', () => {
    const commissionAt = (p: number) => Math.round(p * 0.12 * 100) / 100;
    const s = suggestPrice({ purchaseGross: 8, commissionAt });
    if (!s.ok) throw new Error('brak sugestii');
    expect(s.result.profitNet).toBeGreaterThanOrEqual(10);
    const prev = Math.round((s.priceGross - 1) * 100) / 100;
    const r = calculate({ saleGross: prev, purchaseGross: 8, commissionGross: commissionAt(prev), deliveryFeeGross: 0 });
    expect(meetsThreshold(prev, r)).toBe(false);
  });
});
