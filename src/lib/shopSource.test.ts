import { describe, expect, it } from 'vitest';
import { normalizeSourceUrl, sourceShop } from './shopSource';

describe('normalizeSourceUrl', () => {
  it('Amazon tylko jako karta /dp/ASIN, inne sklepy jako strona produktu bez parametrów śledzących', () => {
    expect(normalizeSourceUrl('https://www.amazon.pl/Lalka/dp/B0ABCDEFGH?th=1')).toEqual({ url: 'https://www.amazon.pl/dp/B0ABCDEFGH', shop: 'amazon.pl', amazon: true });
    expect(normalizeSourceUrl('https://www.amazon.pl/s?k=lalka')).toBeNull();
    expect(normalizeSourceUrl('https://www.empik.com/lalka-barbie,p1234567,zabawki-p?utm_source=x&gclid=1#opinie'))
      .toEqual({ url: 'https://www.empik.com/lalka-barbie,p1234567,zabawki-p', shop: 'empik.com', amazon: false });
    expect(normalizeSourceUrl('https://www.mediaexpert.pl/agd/odkurzacz-xyz?variant=2')?.url).toBe('https://www.mediaexpert.pl/agd/odkurzacz-xyz?variant=2');
    expect(sourceShop('https://allegro.pl/oferta/lalka-123456789')).toBe('allegro.pl');
  });

  it('odrzuca http, adresy IP, porty, strony główne i śmieci', () => {
    for (const bad of ['http://www.empik.com/p1', 'https://192.168.0.1/produkt', 'https://sklep.pl:8443/p', 'https://sklep.pl/', 'lalka', 'https://user:pw@sklep.pl/p']) {
      expect(normalizeSourceUrl(bad)).toBeNull();
    }
  });
});
