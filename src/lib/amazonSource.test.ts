import { describe, expect, it } from 'vitest';
import { normalizeAmazonUrl, parseAmazonHtml, parsePrice } from './amazonSource';

describe('normalizacja linku Amazon', () => {
  it.each([
    ['https://www.amazon.pl/Wykrywacz-Metalu/dp/B0ABCDEFGH/ref=sr_1_1?keywords=x', 'amazon.pl', 'B0ABCDEFGH'],
    ['https://amazon.de/gp/product/b0abcdefgh?th=1', 'amazon.de', 'B0ABCDEFGH'],
    ['https://www.amazon.com/dp/B0ABCDEFGH', 'amazon.com', 'B0ABCDEFGH'],
  ])('%s', (url, market, asin) => {
    expect(normalizeAmazonUrl(url)).toEqual({ marketplace: market, asin, url: `https://www.${market}/dp/${asin}` });
  });
  it.each(['https://evil.com/dp/B0ABCDEFGH', 'https://www.amazon.pl/s?k=x', 'nie link', 'javascript:alert(1)'])('odrzuca %s', (u) =>
    expect(normalizeAmazonUrl(u)).toBeNull());
});

describe('cena', () => {
  it.each([
    ['1 299,00 zł', 1299, 'PLN'], ['49,99&nbsp;zł', 49.99, 'PLN'], ['€12.99', 12.99, 'EUR'], ['1.299,50 €', 1299.5, 'EUR'],
  ])('%s', (t, price, currency) => expect(parsePrice(t)).toEqual({ price, currency }));
  it('brak waluty → null', () => expect(parsePrice('12,99')).toBeNull());
});

describe('parser karty produktu', () => {
  const html = `
    <span id="productTitle" class="a-size-large">  Wykrywacz metalu dla dzieci &amp; dorosłych </span>
    <a id="bylineInfo" href="#">Marka: Acme</a>
    <div id="corePrice_feature_div"><span class="a-price"><span class="a-offscreen">129,99&nbsp;zł</span></span></div>
    <div id="feature-bullets"><ul><li><span class="a-list-item"> Wodoodporna sonda </span></li><li><span class="a-list-item">Regulowana długość</span></li></ul></div>
    <div id="productOverview_feature_div"><table><tr><td><span>Kolor</span></td><td><span>Czarny</span></td></tr></table></div>
    <script>var data = {"colorImages":{"initial":[{"hiRes":"https://m.media-amazon.com/images/I/81a.jpg"},{"hiRes":"https://m.media-amazon.com/images/I/81b.jpg"}]}}</script>`;
  it('odczytuje tytuł, markę, cenę, cechy, parametry i zdjęcia', () => {
    const p = parseAmazonHtml(html, normalizeAmazonUrl('https://www.amazon.pl/dp/B0ABCDEFGH')!, 'T');
    expect(p).toMatchObject({
      title: 'Wykrywacz metalu dla dzieci & dorosłych', brand: 'Acme', price: 129.99, currency: 'PLN',
      bullets: ['Wodoodporna sonda', 'Regulowana długość'], specs: [{ name: 'Kolor', value: 'Czarny' }],
      images: ['https://m.media-amazon.com/images/I/81a.jpg', 'https://m.media-amazon.com/images/I/81b.jpg'], readAt: 'T',
    });
  });
  it('pomija kod skryptów w komórkach parametrów', () => {
    const html = '<span id="productTitle">Czepek</span><div id="productOverview_feature_div"><table><tr><td>Kolor</td><td><script>(function(f){var x=1;})()</script>Niebieski</td></tr></table>';
    expect(parseAmazonHtml(html, normalizeAmazonUrl('https://www.amazon.pl/dp/B0ABCDEFGH')!)!.specs).toEqual([{ name: 'Kolor', value: 'Niebieski' }]);
  });

  it('brak tytułu → null', () => expect(parseAmazonHtml('<html></html>', normalizeAmazonUrl('https://www.amazon.pl/dp/B0ABCDEFGH')!)).toBeNull());
});
