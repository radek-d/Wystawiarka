import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ExtensionAmazonPayloadSchema } from './amazonSource';
import { EXTENSION_GONE, importViaExtension, installedVersion, isExtensionReady, isExtensionWorking, isOlderVersion, pingExtension } from './extensionBridge';
import { fillMaskedArea as fillMaskedAreaTs } from './maskFill';

const require = createRequire(import.meta.url);
const extDir = path.resolve(process.cwd(), 'extension');

type MockElement = {
  tag: string;
  id?: string;
  classes?: string[];
  attrs?: Record<string, string>;
  dataset?: Record<string, string>;
  textContent?: string;
  value?: string;
  currentSrc?: string;
  srcset?: string;
  alt?: string;
  children?: MockElement[];
  matches: (selector: string) => boolean;
  getAttribute: (name: string) => string | null;
  querySelector: (selector: string) => MockElement | null;
  querySelectorAll: (selector: string) => MockElement[];
  closest: (selector: string) => MockElement | null;
};

function makeEl(init: {
  tag: string;
  id?: string;
  classes?: string[];
  attrs?: Record<string, string>;
  dataset?: Record<string, string>;
  textContent?: string;
  value?: string;
  currentSrc?: string;
  srcset?: string;
  alt?: string;
  children?: MockElement[];
}): MockElement {
  const el: MockElement = {
    tag: init.tag.toLowerCase(),
    id: init.id,
    classes: init.classes ?? [],
    attrs: init.attrs ?? {},
    dataset: init.dataset ?? {},
    textContent: init.textContent ?? '',
    value: init.value,
    currentSrc: init.currentSrc,
    srcset: init.srcset,
    alt: init.alt ?? '',
    children: init.children ?? [],
    matches(selector: string) {
      return selector.split(',').some((part) => {
        const s = part.trim();
        if (!s) return false;
        if (s.startsWith('#')) return this.id === s.slice(1);
        if (s.startsWith('.')) return (this.classes ?? []).includes(s.slice(1));
        return this.tag === s.toLowerCase();
      });
    },
    getAttribute(name: string) {
      return this.attrs?.[name] ?? null;
    },
    querySelector(selector: string) {
      return this.querySelectorAll(selector)[0] ?? null;
    },
    querySelectorAll(selector: string) {
      const results: MockElement[] = [];
      const visit = (node: MockElement) => {
        for (const child of node.children ?? []) {
          if (child.matches(selector)) results.push(child);
          visit(child);
        }
      };
      visit(this);
      return results;
    },
    closest() {
      return null;
    },
  };
  return el;
}

function makeMockDocument(bySelector: Record<string, MockElement[]>) {
  const querySelectorAll = (selector: string): MockElement[] => {
    const out: MockElement[] = [];
    for (const part of selector.split(',')) {
      const key = part.trim();
      if (bySelector[key]) out.push(...bySelector[key]);
    }
    return out;
  };
  return {
    querySelector: (selector: string) => querySelectorAll(selector)[0] ?? null,
    querySelectorAll,
  };
}

describe('extension/amazon-links.js', () => {
  it('normalizes Amazon product URLs to /dp/ASIN', () => {
    const amazonLinks = require(path.join(extDir, 'amazon-links.js'));
    expect(amazonLinks.product('https://www.amazon.pl/dp/B0ABCDEFGH')).toEqual({
      asin: 'B0ABCDEFGH',
      url: 'https://www.amazon.pl/dp/B0ABCDEFGH',
    });
    expect(amazonLinks.product('https://www.amazon.de/Produkt/dp/b0abcdefgh/ref=sr_1_1?th=1')).toEqual({
      asin: 'B0ABCDEFGH',
      url: 'https://www.amazon.de/dp/B0ABCDEFGH',
    });
  });

  it('strictPage rejects shorteners and returns normalized product URL for Amazon product links', () => {
    const amazonLinks = require(path.join(extDir, 'amazon-links.js'));
    expect(amazonLinks.strictPage('https://amzn.to/abc')).toBeNull();
    expect(amazonLinks.strictPage('https://amzn.eu/d/abc123')).toBeNull();
    expect(amazonLinks.strictPage('https://a.co/d/abc123')).toBeNull();
    expect(amazonLinks.strictPage('https://www.amazon.pl/dp/B0ABCDEFGH?ref=foo')).toBe(
      'https://www.amazon.pl/dp/B0ABCDEFGH',
    );
  });

  it('sourcePage przyjmuje Amazon i strony produktów innych sklepów (link przy zamówieniu Allegro)', () => {
    const amazonLinks = require(path.join(extDir, 'amazon-links.js'));
    expect(amazonLinks.sourcePage('https://www.amazon.pl/Lalka/dp/B0ABCDEFGH?th=1')).toBe('https://www.amazon.pl/dp/B0ABCDEFGH');
    expect(amazonLinks.sourcePage(' https://www.empik.com/lalka,p123,zabawki-p#opinie ')).toBe('https://www.empik.com/lalka,p123,zabawki-p');
    expect(amazonLinks.shopName('https://www.mediaexpert.pl/agd/odkurzacz')).toBe('mediaexpert.pl');
    expect(amazonLinks.shopName('https://www.amazon.pl/dp/B0ABCDEFGH')).toBe('Amazon');
    // Amazon bez /dp/, strona główna, http, port i adresy bez domeny nie przechodzą.
    for (const bad of ['https://www.amazon.pl/s?k=lalka', 'https://www.empik.com/', 'http://www.empik.com/lalka', 'https://empik.com:8443/x', 'https://127.0.0.1/x', 'https://wystawiarka.vercel.app/offers', 'lalka']) {
      expect(amazonLinks.sourcePage(bad)).toBeNull();
    }
  });
});

describe('extension/gallery.js', () => {
  it('readAmazonProduct extracts structured title, brand, priceText, bullets, specs, asin, url, and photos', () => {
    const { readAmazonProduct } = require(path.join(extDir, 'gallery.js'));

    const row1 = makeEl({
      tag: 'tr',
      children: [
        makeEl({ tag: 'th', textContent: 'Kolor' }),
        makeEl({ tag: 'td', textContent: 'Niebieski' }),
      ],
    });
    const row2 = makeEl({
      tag: 'tr',
      children: [
        makeEl({ tag: 'td', textContent: 'Waga' }),
        makeEl({ tag: 'td', textContent: '1,8 kg' }),
      ],
    });

    const hero = makeEl({
      tag: 'img',
      id: 'landingImage',
      attrs: { src: 'https://m.media-amazon.com/images/I/81test123._AC_SX679_.jpg' },
      dataset: { oldHires: 'https://m.media-amazon.com/images/I/81test123._AC_SL1500_.jpg' },
      currentSrc: 'https://m.media-amazon.com/images/I/81test123._AC_SX679_.jpg',
    });

    const doc = makeMockDocument({
      '#productTitle': [makeEl({ tag: 'span', id: 'productTitle', textContent: '  Wiertarka udarowa Bosch GSB 13 RE  ' })],
      '#bylineInfo': [makeEl({ tag: 'a', id: 'bylineInfo', textContent: 'Marka: Bosch' })],
      '#corePrice_feature_div .a-price .a-offscreen': [makeEl({ tag: 'span', textContent: '129,99 zł' })],
      '#feature-bullets li .a-list-item': [
        makeEl({ tag: 'span', textContent: 'Moc 600 W' }),
        makeEl({ tag: 'span', textContent: 'Uchwyt szybkozaciskowy' }),
        makeEl({ tag: 'span', textContent: 'Pokaż więcej' }),
      ],
      '#productDescription p': [makeEl({ tag: 'p', textContent: 'Solidna wiertarka do zastosowań domowych.' })],
      '#productOverview_feature_div tr': [row1, row2],
      '#landingImage': [hero],
      'input#ASIN': [makeEl({ tag: 'input', id: 'ASIN', value: 'B0ABCDEFGH' })],
      '[data-csa-c-delivery-time]': [makeEl({ tag: 'span', attrs: { 'data-csa-c-delivery-time': 'piątek, 13 grudnia' } })],
      '#availability': [makeEl({ tag: 'div', id: 'availability', textContent: '  Obecnie niedostępny. ' })],
      script: [makeEl({ tag: 'script', textContent: 'var data = { "dimensionValuesDisplayData" : {"B0ABCDEFGH":["Niebieski"],"B0ZZZZZZZ1":["Czarny"],"B0ZZZZZZZ2":["Czerwony","XL"]}, "other": 1 };' })],
    });

    const result = readAmazonProduct(doc, 'https://www.amazon.pl/Wiertarka/dp/B0ABCDEFGH/ref=sr_1_1');
    expect(result).not.toBeNull();
    expect(result.title).toBe('Wiertarka udarowa Bosch GSB 13 RE');
    expect(result.brand).toBe('Bosch');
    expect(result.priceText).toBe('129,99 zł');
    expect(result.bullets).toEqual(['Moc 600 W', 'Uchwyt szybkozaciskowy']);
    expect(result.specs).toEqual([
      { name: 'Kolor', value: 'Niebieski' },
      { name: 'Waga', value: '1,8 kg' },
    ]);
    expect(result.asin).toBe('B0ABCDEFGH');
    expect(result.url).toBe('https://www.amazon.pl/dp/B0ABCDEFGH');
    expect(result.photos).toEqual(['https://m.media-amazon.com/images/I/81test123.jpg']);
    expect(result.description).toContain('Moc 600 W');
    expect(result.description).toContain('Kolor: Niebieski');
    expect(result.deliveryText).toBe('piątek, 13 grudnia');
    expect(result.availabilityText).toBe('Obecnie niedostępny.');
    expect(result.variants).toEqual([{ asin: 'B0ZZZZZZZ1', label: 'Czarny' }, { asin: 'B0ZZZZZZZ2', label: 'Czerwony / XL' }]);

    const parsed = ExtensionAmazonPayloadSchema.safeParse(result);
    expect(parsed.success).toBe(true);
  });

  it('readAmazonProduct returns null when #productTitle is missing', () => {
    const { readAmazonProduct } = require(path.join(extDir, 'gallery.js'));
    const doc = makeMockDocument({
      'meta[property="og:title"]': [makeEl({ tag: 'meta', attrs: { content: 'Amazon.pl' } })],
    });
    expect(readAmazonProduct(doc, 'https://www.amazon.pl/dp/B0ABCDEFGH')).toBeNull();
  });
});

describe('extension/gallery.js: „Wszystkie opcje zakupu”', () => {
  const { bestBuyingOption, withBuyingOptions } = require(path.join(extDir, 'gallery.js'));
  const offer = (heading: string, price: string, delivery: string | null, time = 'środa, 23 grudnia') => makeMockDocument({
    '#aod-offer-heading': [makeEl({ tag: 'div', textContent: heading })],
    '.a-price .a-offscreen': [makeEl({ tag: 'span', textContent: price })],
    ...(delivery == null ? {} : { '[data-csa-c-delivery-price]': [makeEl({ tag: 'span', attrs: { 'data-csa-c-delivery-price': delivery, 'data-csa-c-delivery-time': time } })] }),
  }) as unknown as MockElement;
  const list = (...offers: MockElement[]) => makeMockDocument({ '#aod-offer': offers });

  it('wybiera najtańszą nową ofertę razem z dostawą', () => {
    expect(bestBuyingOption(list(offer('Nowe', '199,99 zł', 'DARMOWA')))).toEqual({ priceText: '199,99 zł', deliveryText: 'środa, 23 grudnia', availabilityText: null });
    expect(bestBuyingOption(list(
      offer('Nowe', '1 180,00 zł', '30,00 zł', 'piątek, 18 grudnia'), offer('Nowe', '1 199,99 zł', 'DARMOWA'),
      offer('Używane - Jak nowe', '99,00 zł', 'DARMOWA'), offer('Nowe', '50,00 zł', null),
    ))?.priceText).toBe('1199,99 zł');
    expect(bestBuyingOption(list(offer('Używane - Dobry', '99,00 zł', 'DARMOWA')))).toBeNull();
    expect(bestBuyingOption(list())).toBeNull();
  });

  it('otwiera listę tylko wtedy, gdy karta amazon.pl nie ma ceny', async () => {
    const page = (offers: MockElement[]) => {
      const shown: MockElement[] = [];
      let clicks = 0;
      const button = { click: () => { clicks++; shown.push(...offers); } };
      return { clicks: () => clicks, doc: {
        defaultView: { addEventListener: () => {} },
        querySelector: (s: string) => (s.includes('buying-choices') ? button : shown[0] ?? null),
        querySelectorAll: () => shown,
      } };
    };
    const product = { url: 'https://www.amazon.pl/dp/B0ABCDEFGH', priceText: null, availabilityText: 'Obecnie niedostępny' };
    const a = page([offer('Nowe', '199,99 zł', 'DARMOWA')]);
    expect(await withBuyingOptions(product, a.doc, 1500)).toMatchObject({ priceText: '199,99 zł', deliveryText: 'środa, 23 grudnia', availabilityText: null });
    expect(a.clicks()).toBe(1);
    const b = page([offer('Używane', '9,99 zł', 'DARMOWA')]);
    expect(await withBuyingOptions(product, b.doc, 50)).toEqual(product);
    const c = page([offer('Nowe', '9,99 zł', 'DARMOWA')]);
    const priced = { ...product, priceText: '129,99 zł' };
    expect(await withBuyingOptions(priced, c.doc, 50)).toBe(priced);
    expect(c.clicks()).toBe(0);
  });
});

describe('extension/gallery.js: readAgentPage', () => {
  const { readAgentPage } = require(path.join(extDir, 'gallery.js'));
  const SEARCH = 'https://www.amazon.pl/s?k=lampki';
  const login = (text: string, href: string) => makeEl({ tag: 'a', textContent: text, attrs: { href } });
  const loggedOut = login('Witaj, Zaloguj się', 'https://www.amazon.pl/ap/signin');
  const resultCard = (asin: string, parts: Record<string, MockElement[]>) => ({ ...makeMockDocument(parts), getAttribute: () => asin }) as unknown as MockElement;

  it('czyta wyniki wyszukiwania bez powtórzeń i pustych numerów', () => {
    const lamp = {
      h2: [makeEl({ tag: 'h2', textContent: ' Lampka  LED ' })],
      '.a-icon-alt': [makeEl({ tag: 'span', textContent: '4,5 z 5 gwiazdek' })],
      'a[href*="customerReviews"]': [makeEl({ tag: 'a', textContent: '1 234' })],
      span: [makeEl({ tag: 'span', textContent: '89,99 zł' }), makeEl({ tag: 'span', textContent: 'Kupiono ponad 100 w zeszłym miesiącu' })],
    };
    const doc = makeMockDocument({
      '#nav-link-accountList': [loggedOut],
      '[data-component-type="s-search-result"][data-asin]': [resultCard('B0ABCDEFGH', lamp), resultCard('B0ABCDEFGH', lamp), resultCard('', {}), resultCard('B0ABCDEFG2', {})],
    });
    expect(readAgentPage(doc, SEARCH)).toEqual({
      blocked: false, signedIn: false,
      results: [
        { asin: 'B0ABCDEFGH', title: 'Lampka LED', ratingText: '4,5 z 5 gwiazdek', reviewsText: '1 234', boughtText: 'Kupiono ponad 100 w zeszłym miesiącu' },
        { asin: 'B0ABCDEFG2', title: 'B0ABCDEFG2', ratingText: null, reviewsText: null, boughtText: null },
      ],
    });
  });

  it('rozpoznaje zalogowane konto i stronę z pytaniem o robota', () => {
    expect(readAgentPage(makeMockDocument({ '#nav-link-accountList': [login('Witaj, Jan Konto i listy', 'https://www.amazon.pl/gp/css/homepage.html')] }), SEARCH).signedIn).toBe(true);
    expect(readAgentPage(makeMockDocument({ '#captchacharacters': [makeEl({ tag: 'input' })] }), 'https://www.amazon.pl/dp/B0ABCDEFGH')).toMatchObject({ blocked: true, product: null });
  });
});

describe('extension/manual-fill.js', () => {
  it('produces identical pixel output to src/lib/maskFill.ts', () => {
    const { fillMaskedArea } = require(path.join(extDir, 'manual-fill.js'));
    const width = 5;
    const height = 5;
    const srcPixels = new Uint8ClampedArray(width * height * 4);
    const maskPixels = new Uint8ClampedArray(width * height * 4);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        srcPixels[idx] = x * 40 + 20;
        srcPixels[idx + 1] = y * 40 + 10;
        srcPixels[idx + 2] = (x + y) * 20;
        srcPixels[idx + 3] = 255;
        // Mask the inner 3x3 region
        if (x >= 1 && x <= 3 && y >= 1 && y <= 3) {
          maskPixels[idx + 3] = 255;
        }
      }
    }

    const imgExt = { width, height, data: new Uint8ClampedArray(srcPixels) };
    const imgTs = { width, height, data: new Uint8ClampedArray(srcPixels) };
    const mask = { width, height, data: maskPixels };

    fillMaskedArea(imgExt, mask);
    fillMaskedAreaTs(imgTs, mask);

    expect(Array.from(imgExt.data)).toEqual(Array.from(imgTs.data));
  });

  it('throws when 100% of pixels are masked', () => {
    const { fillMaskedArea } = require(path.join(extDir, 'manual-fill.js'));
    const width = 3;
    const height = 3;
    const img = { width, height, data: new Uint8ClampedArray(width * height * 4) };
    const mask = { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) };

    expect(() => fillMaskedArea(img, mask)).toThrow(/Pozostaw fragment tła poza zaznaczeniem/);
  });
});

describe('src/lib/extensionBridge.ts', () => {
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;

  afterEach(() => {
    if (origWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      globalThis.window = origWindow;
    }
    if (origDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      globalThis.document = origDocument;
    }
  });

  function installMockBrowser(responder?: (data: Record<string, unknown>) => Record<string, unknown> | null) {
    const listeners = new Set<(event: MessageEvent) => void>();
    const mockWin = {
      dispatchEvent: () => true,
      location: { origin: 'http://localhost:3000' },
      addEventListener: (_type: string, fn: (event: MessageEvent) => void) => listeners.add(fn),
      removeEventListener: (_type: string, fn: (event: MessageEvent) => void) => listeners.delete(fn),
      postMessage: (data: Record<string, unknown>) => {
        if (!responder) return;
        const reply = responder(data);
        if (!reply) return;
        queueMicrotask(() => {
          for (const fn of [...listeners]) {
            fn({ source: mockWin, origin: 'http://localhost:3000', data: reply } as unknown as MessageEvent);
          }
        });
      },
    };
    const mockDoc = {
      documentElement: { dataset: { wystawiarkaExtension: 'ready' } },
    };
    (globalThis as unknown as { window: unknown }).window = mockWin;
    (globalThis as unknown as { document: unknown }).document = mockDoc;
  }

  it('detects extension readiness via documentElement dataset', () => {
    expect(isExtensionReady()).toBe(false);
    expect(installedVersion()).toBeNull();
    installMockBrowser();
    expect(isExtensionReady()).toBe(true);
    expect(installedVersion()).toBe('0');
    document.documentElement.dataset.wystawiarkaVersion = '2.10.1';
    expect(installedVersion()).toBe('2.10.1');
  });

  it('porównuje wersje wtyczki liczbowo', () => {
    for (const old of ['0', '2.9.2', '2.10', '2.10.0']) expect(isOlderVersion(old, '2.10.1')).toBe(true);
    for (const ok of ['2.10.1', '2.11', '3.0.0']) expect(isOlderVersion(ok, '2.10.1')).toBe(false);
  });

  it('pingExtension resolves true on matching pong and false on timeout', async () => {
    installMockBrowser((data) =>
      data.type === 'wystawiarka-amazon-ping'
        ? { type: 'wystawiarka-amazon-pong', id: data.id, ok: true }
        : null,
    );
    await expect(pingExtension(200)).resolves.toBe(true);

    installMockBrowser(() => null);
    await expect(pingExtension(30)).resolves.toBe(false);
  });

  it('odróżnia działającą wtyczkę od kopii odciętej po przeładowaniu', async () => {
    const answer = (error: string) => installMockBrowser((data) => ({ type: 'wystawiarka-amazon-result', id: data.id, result: { error } }));
    answer('Wklej prawidłowy link HTTPS do produktu Amazon (/dp/ASIN).');
    await expect(isExtensionWorking()).resolves.toBe(true);
    // Tekst z wystawiarka-bridge.js: zmiana po jednej stronie ma wywrócić ten test.
    const gone = readFileSync(new URL('../../extension/wystawiarka-bridge.js', import.meta.url), 'utf8').match(/error: '(Wtyczka[^']+)'/)![1];
    answer(gone);
    await expect(isExtensionWorking()).resolves.toBe(false);
    await expect(importViaExtension('https://www.amazon.pl/dp/B0ABCDEFGH', 500)).rejects.toThrow(EXTENSION_GONE);
  });

  it('importViaExtension validates payload with ExtensionAmazonPayloadSchema and surfaces errors', async () => {
    installMockBrowser((data) =>
      data.type === 'wystawiarka-amazon-import'
        ? {
            type: 'wystawiarka-amazon-result',
            id: data.id,
            result: {
              title: 'Bosch GSB 13 RE',
              brand: 'Bosch',
              priceText: '129,99 zł',
              bullets: ['Moc 600 W'],
              specs: [{ name: 'Kolor', value: 'Niebieski' }],
              photos: ['https://m.media-amazon.com/images/I/81test123.jpg'],
              asin: 'B0ABCDEFGH',
              url: 'https://www.amazon.pl/dp/B0ABCDEFGH',
            },
          }
        : null,
    );
    const payload = await importViaExtension('https://www.amazon.pl/dp/B0ABCDEFGH', 500);
    expect(payload.title).toBe('Bosch GSB 13 RE');
    expect(payload.priceText).toBe('129,99 zł');
    expect(payload.photos).toEqual(['https://m.media-amazon.com/images/I/81test123.jpg']);

    installMockBrowser((data) =>
      data.type === 'wystawiarka-amazon-import'
        ? { type: 'wystawiarka-amazon-result', id: data.id, result: { error: 'Brak karty produktu' } }
        : null,
    );
    await expect(importViaExtension('https://www.amazon.pl/dp/B0ABCDEFGH', 500)).rejects.toThrow(
      'Brak karty produktu',
    );
  });
});

it('allegroOfferId czyta numer oferty tylko z linku do oferty', () => {
  const id = require(path.join(extDir, 'allegro-orders.js')) as (href: string, text?: string) => string | null;
  expect(id('https://allegro.pl/oferta/mis-pluszowy-20-cm-18044190725')).toBe('18044190725');
  expect(id('https://allegro.pl/oferta/18044190725?utm=1')).toBe('18044190725');
  expect(id('https://allegro.pl/produkt/mis-abc?offerId=18044190725')).toBe('18044190725');
  for (const other of ['https://salescenter.allegro.com/orders/18044190725', 'tel:48600700800', 'https://allegro.pl/oferta/mis-20']) expect(id(other)).toBeNull();
  // Zamówienie z allegro.cz: link „nr:” z samym numerem, niezależnie od adresu.
  expect(id('https://allegro.cz/nabidka/nerf-elite-16848529671', ' 16848529671 ')).toBe('16848529671');
  expect(id('https://salescenter.allegro.com/offer/16848529671', '16848529671')).toBe('16848529671');
  expect(id('https://salescenter.allegro.com/orders/abc', '16848529671')).toBeNull();
  expect(id('tel:668490755', '668490755')).toBeNull(); // telefon kupującego nie trafia do Wystawiarki
});

it('cartButton wskazuje koszyk tylko dla produktu z Wystawiarki', () => {
  const cartButton = require(path.join(extDir, 'amazon-cart.js')) as (doc: unknown, asin: string, qty?: number) => { button?: unknown; select?: unknown; error?: string } | null;
  const button = makeEl({ tag: 'input' });
  const page = (asin: string, ...buttons: MockElement[]) => makeMockDocument({ 'input#ASIN': [makeEl({ tag: 'input', value: asin })], '#add-to-cart-button': buttons });
  expect(cartButton(page('B0BBN8VCXT', button), 'B0BBN8VCXT')).toEqual({ button });
  expect(cartButton(page('B0BBN8VCXT'), 'B0BBN8VCXT')).toBeNull();
  expect(cartButton(page('B0INNYWAR1', button), 'B0BBN8VCXT')?.error).toMatch(/inny wariant/);
  expect(cartButton(makeMockDocument({ '#add-to-cart-button': [button] }), 'B0BBN8VCXT')).toBeNull();
  // 2 sztuki z zamówienia: lista „Ilość” musi mieć 2, inaczej nic nie klikamy.
  const select = { options: [{ value: '1' }, { value: '2' }, { value: '3' }] } as unknown as MockElement;
  const withQty = makeMockDocument({ 'input#ASIN': [makeEl({ tag: 'input', value: 'B0BBN8VCXT' })], '#add-to-cart-button': [button], 'select#quantity': [select] });
  expect(cartButton(withQty, 'B0BBN8VCXT', 2)).toEqual({ button, select });
  expect(cartButton(withQty, 'B0BBN8VCXT', 5)?.error).toMatch(/5 szt/);
  expect(cartButton(page('B0BBN8VCXT', button), 'B0BBN8VCXT', 2)?.error).toMatch(/ręcznie/);
});
