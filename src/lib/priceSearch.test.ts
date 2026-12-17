import { describe, expect, it } from 'vitest';
import { lowestPrice99 } from './priceSearch';
import { DEFAULT_THRESHOLDS, roundUpCents, suggestPrice } from './pricingCalculator';

// Prowizja ze skokiem stawki od 100 zł (5% → 30%) — marża spada na granicy, więc nie jest monotoniczna w przedziale 0–499,99.
const stepAt100 = (p: number) => roundUpCents(p < 100 ? p * 0.05 : p * 0.3);
const flat = (p: number) => roundUpCents(p * 0.1);

async function search(purchaseGross: number, commission: (p: number) => number) {
  const asked = new Set<number>();
  const s = await lowestPrice99({
    purchaseGross, thresholds: DEFAULT_THRESHOLDS,
    commissionAt: async (p) => { asked.add(p); return commission(p); },
  });
  // Wzorzec: pełne przejście po wszystkich cenach X,99.
  const oracle = suggestPrice({ purchaseGross, commissionAt: commission });
  return { s, oracle, calls: asked.size };
}

describe('lowestPrice99 — najniższa cena ,99 przy prowizji z Allegro', () => {
  it('skok prowizji przy 100 zł: znajduje cenę poniżej skoku (99,99), a nie dopiero za nim', async () => {
    const { s, oracle } = await search(58, stepAt100);
    expect(oracle.ok && oracle.priceGross).toBeLessThanOrEqual(99.99);
    expect(s?.priceGross).toBe(oracle.ok ? oracle.priceGross : null);
  });

  it('skok prowizji przy 100 zł: gdy 99,99 nie wystarcza, wynik jest powyżej skoku', async () => {
    const { s, oracle } = await search(59, stepAt100);
    expect(oracle.ok && oracle.priceGross).toBeGreaterThan(99.99);
    expect(s?.priceGross).toBe(oracle.ok ? oracle.priceGross : null);
  });

  it('zgadza się z pełnym przejściem dla wielu kosztów zakupu (granice 100, 500 i 1000 zł)', async () => {
    for (const commission of [stepAt100, flat]) {
      for (let purchase = 5; purchase <= 900; purchase += 13) {
        const { s, oracle } = await search(purchase, commission);
        expect(s?.priceGross ?? null, `zakup ${purchase}`).toBe(oracle.ok ? oracle.priceGross : null);
      }
    }
  });

  it('wokół 499,99/500,99 i 999,99/1000,99 wybiera niższy próg przedziału, gdy się opłaca', async () => {
    // Zakup tuż pod granicą: 20% marży do 499,99 nieosiągalne, 15% od 500,00 tak → 500,99, proponowane jako 499,99 (decyzja 17.12.2026).
    const { s: s500, oracle: o500 } = await search(300, flat);
    expect(o500.ok && o500.priceGross).toBe(499.99);
    expect(s500?.priceGross).toBe(499.99);
    const { s: s1000, oracle: o1000 } = await search(700, flat);
    expect(o1000.ok && o1000.priceGross).toBe(999.99);
    expect(s1000?.priceGross).toBe(999.99);
  });

  it('przy prowizji liniowej wystarcza kilkanaście zapytań', async () => {
    const { calls } = await search(120, flat);
    expect(calls).toBeLessThan(25);
  });
});
