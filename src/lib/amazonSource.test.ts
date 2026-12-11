import { describe, expect, it } from 'vitest';
import {
  ExtensionAmazonPayloadSchema,
  normalizeAmazonUrl,
  normalizeExtensionProduct,
  parseAmazonHtml,
  parsePrice,
  readBoundedBytes,
} from './amazonSource';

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

  it('nie rzuca RangeError przy nieprawidłowych encjach numerycznych i surogatach', () => {
    const broken = '<span id="productTitle">Produkt &#99999999; test &#55296; &#57343; &#65;</span>';
    const p = parseAmazonHtml(broken, normalizeAmazonUrl('https://www.amazon.pl/dp/B0ABCDEFGH')!, 'T');
    expect(p).not.toBeNull();
    expect(p!.title).toBe('Produkt test A');
  });
});

describe('normalizeExtensionProduct', () => {
  const link = normalizeAmazonUrl('https://www.amazon.pl/dp/B0ABCDEFGH')!;

  it('parsuje cenę PLN, czyści markę, filtruje zdjęcia do domen Amazon i usuwa HTML/znaki sterujące', () => {
    const raw = ExtensionAmazonPayloadSchema.parse({
      title: '<b>Wiertarka\x00 udarowa\x07</b>',
      brand: 'Marka: Bosch',
      priceText: '149,99 zł',
      bullets: ['<i>Moc 700W</i>', '  \x01  '],
      description: '<script>alert(1)</script>Solidny opis\x0b produktu',
      specs: [{ name: '<b>Kolor</b>', value: 'Zielony\x00' }],
      photos: [
        'https://m.media-amazon.com/images/I/81a.jpg',
        'https://images-eu.ssl-images-amazon.com/images/I/81b.jpg',
        'http://m.media-amazon.com/images/I/http-only.jpg',
        'https://evil.example.com/images/I/81c.jpg',
        'https://m.media-amazon.com.evil.com/images/I/81d.jpg',
        'not-a-url',
      ],
    });
    const product = normalizeExtensionProduct(raw, link, 'T');
    expect(product).toEqual({
      link,
      title: 'Wiertarka udarowa',
      brand: 'Bosch',
      price: 149.99,
      currency: 'PLN',
      bullets: ['Moc 700W'],
      description: 'Solidny opis produktu',
      specs: [{ name: 'Kolor', value: 'Zielony' }],
      images: [
        'https://m.media-amazon.com/images/I/81a.jpg',
        'https://images-eu.ssl-images-amazon.com/images/I/81b.jpg',
      ],
      readAt: 'T',
      deliveryText: null,
      variants: [],
    });
  });

  it('zachowuje cenę i walutę EUR z priceText', () => {
    const raw = ExtensionAmazonPayloadSchema.parse({
      title: 'Lampka LED',
      priceText: '€29.99',
    });
    const product = normalizeExtensionProduct(raw, link, 'T');
    expect(product.price).toBe(29.99);
    expect(product.currency).toBe('EUR');
  });
});

describe('readBoundedBytes', () => {
  it('zwraca bufor gdy strumień mieści się w limicie', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.enqueue(new Uint8Array([4, 5]));
        controller.close();
      },
    });
    const res = new Response(stream);
    const buf = await readBoundedBytes(res, 5);
    expect(buf).toEqual(Buffer.from([1, 2, 3, 4, 5]));
  });

  it('przerywa i rzuca błąd gdy strumień przekracza maxBytes bez nagłówka Content-Length', async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(64));
      },
      cancel() {
        cancelled = true;
      },
    });
    const res = new Response(stream);
    await expect(readBoundedBytes(res, 100)).rejects.toThrow();
    expect(cancelled).toBe(true);
  });

  it('odrzuca od razu gdy Content-Length przekracza maxBytes', async () => {
    const res = new Response('abcdef', { headers: { 'content-length': '500' } });
    await expect(readBoundedBytes(res, 100)).rejects.toThrow();
  });
});
