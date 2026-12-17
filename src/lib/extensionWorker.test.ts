// Usługa w tle wtyczki: odczyty Amazon idą w jednym zminimalizowanym oknie, nigdy między kartami użytkownika.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const code = (f: string) => readFileSync(path.resolve(process.cwd(), 'extension', f), 'utf8');
const URL_OK = 'https://www.amazon.pl/dp/B0TEST0001';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

function loadWorker() {
  const store: Record<string, unknown> = {};
  const tabs = new Map<number, { id: number; windowId: number; url: string }>();
  const windows = new Map<number, { id: number; incognito: boolean }>();
  const opened: { url: string; windowId?: number }[] = [];
  const created: Record<string, unknown>[] = [];
  const handlers: ((m: unknown, s: unknown, r: (x: unknown) => void) => unknown)[] = [];
  let next = 100;
  const loading = new Set<number>();
  const addTab = (url: string, windowId: number) => { const t = { id: next++, windowId, url }; tabs.set(t.id, t); return t; };
  const event = { addListener: () => {} };
  const fetch = vi.fn();
  const sendMessage = vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => ({ title: 'Lampka', bullets: ['x'] }));
  const executeScript = vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => [{ result: null }]);
  const chrome = {
    scripting: { executeScript },
    runtime: { id: 'ext', onMessage: { addListener: (h: (typeof handlers)[number]) => handlers.push(h) } },
    action: { onClicked: event }, downloads: { onChanged: event }, extension: { isAllowedIncognitoAccess: async () => true },
    storage: { local: {}, session: {
      get: async (k: string) => ({ [k]: store[k] }), set: async (o: object) => { Object.assign(store, o); }, remove: async (k: string) => { delete store[k]; },
    } },
    windows: {
      get: async (id: number) => { const w = windows.get(id); if (!w) throw new Error('brak okna'); return w; },
      create: async (o: { url: string; incognito: boolean }) => { created.push(o); const w = { id: next++, incognito: o.incognito }; windows.set(w.id, w); addTab(o.url, w.id); return w; },
    },
    tabs: {
      create: async (o: { url: string; windowId?: number }) => { opened.push(o); return addTab(o.url, o.windowId ?? 1); },
      query: async (q: { windowId: number }) => [...tabs.values()].filter((t) => t.windowId === q.windowId),
      get: async (id: number) => ({ ...tabs.get(id), status: loading.has(id) ? 'loading' : 'complete' }),
      remove: async (id: number) => { const t = tabs.get(id); tabs.delete(id); if (t && ![...tabs.values()].some((x) => x.windowId === t.windowId)) windows.delete(t.windowId); },
      sendMessage,
    },
  };
  const ctx = vm.createContext({ chrome, URL, fetch, AbortSignal, setTimeout, clearTimeout, importScripts: (f: string) => vm.runInContext(code(f), ctx) });
  vm.runInContext(code('worker.js'), ctx);
  const read = async (url: string) => {
    let answer: unknown;
    for (const h of handlers) h({ type: 'wystawiarka-import-product', url }, { id: 'ext', frameId: 0, url: 'https://wystawiarka.vercel.app/offers' }, (r) => { answer = r; });
    await vi.advanceTimersByTimeAsync(2000);
    return answer;
  };
  return { read, handlers, fetch, sendMessage, executeScript, opened, created, tabs, windows, loading, ctx };
}

it('link do innego sklepu czyta w oknie odczytów cenę i dostawę ze strony; http i Amazon bez /dp/ odrzuca', async () => {
  const w = loadWorker();
  const page = { title: 'Lalka', url: 'https://www.empik.com/lalka,p1', priceText: '89.99 PLN', availabilityText: null, deliveryText: 'Dostawa jutro' };
  w.executeScript.mockResolvedValueOnce([{ result: null }]).mockResolvedValue([{ result: page }]);
  expect(await w.read('https://www.empik.com/lalka,p1')).toEqual(page);
  expect(w.opened.at(-1)).toMatchObject({ url: 'https://www.empik.com/lalka,p1', active: false });
  expect(w.created[0]).toMatchObject({ state: 'minimized', incognito: false });
  expect(await w.read('http://www.empik.com/lalka,p1')).toMatchObject({ error: expect.stringContaining('Wklej prawidłowy link') });
  expect(await w.read('https://www.amazon.pl/s?k=lalka')).toMatchObject({ error: expect.stringContaining('Wklej prawidłowy link') });
});

it('readShopPage: cena i dostępność z JSON-LD, termin dostawy z linii strony bez zwrotów', () => {
  const { ctx } = loadWorker();
  const ld = { '@context': 'https://schema.org', '@graph': [{ '@type': 'Product', name: 'Lalka Syrenka', offers: { '@type': 'Offer', price: '129,99', priceCurrency: 'PLN', availability: 'https://schema.org/InStock' } }] };
  ctx.location = { href: 'https://www.mediaexpert.pl/lalka' };
  ctx.document = {
    title: 'Lalka | Media Expert',
    querySelectorAll: () => [{ textContent: JSON.stringify(ld) }],
    querySelector: () => null,
    body: { innerText: 'Lalka Syrenka\nZwrot do 30 dni\nDarmowa dostawa od 99 zł\nKurier\ndostawa czw. 18 gru.\nOpinie' },
  };
  expect(vm.runInContext('readShopPage()', ctx)).toEqual({
    title: 'Lalka Syrenka', url: 'https://www.mediaexpert.pl/lalka', priceText: '129.99 PLN', availabilityText: null, deliveryText: 'Kurier dostawa czw. 18 gru.',
  });
  ctx.document = { title: 'Lalka', querySelectorAll: () => [], querySelector: () => null, body: { innerText: 'Produkt chwilowo niedostępny' } };
  expect(vm.runInContext('readShopPage()', ctx)).toMatchObject({ priceText: null, availabilityText: 'Obecnie niedostępny', title: 'Lalka' });
});

it('podaje linki Amazon tylko stronom Allegro i tylko dla numerów ofert', async () => {
  const w = loadWorker();
  const ask = async (ids: unknown, url = 'https://salescenter.allegro.com/orders') => {
    let answer: unknown = 'brak odpowiedzi';
    for (const h of w.handlers) h({ type: 'wystawiarka-offer-links', ids }, { id: 'ext', frameId: 0, url }, (r) => { answer = r; });
    await vi.advanceTimersByTimeAsync(0);
    return answer;
  };
  w.fetch.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ links: { '18044190725': URL_OK } }) });
  expect(await ask(['18044190725'])).toEqual({ links: { '18044190725': URL_OK } });
  expect(w.fetch.mock.calls[0][0]).toBe('https://wystawiarka.vercel.app/api/extension/amazon-links?ids=18044190725');
  w.fetch.mockResolvedValueOnce({ ok: false, status: 401 });
  expect(await ask(['18044190725'])).toEqual({ loggedOut: true });
  expect(await ask(['18044190725'], 'https://allegro.pl.example.com/')).toBe('brak odpowiedzi');
  expect(await ask(['1&x=2'])).toBe('brak odpowiedzi');
  expect(w.fetch).toHaveBeenCalledTimes(2);
});

it('zapisuje link Amazon tylko ze stron Allegro i tylko poprawny link do produktu', async () => {
  const w = loadWorker();
  const save = async (id: unknown, url: unknown, from = 'https://salescenter.allegro.com/orders') => {
    let answer: unknown = 'brak odpowiedzi';
    for (const h of w.handlers) h({ type: 'wystawiarka-save-link', id, url }, { id: 'ext', frameId: 0, url: from }, (r) => { answer = r; });
    await vi.advanceTimersByTimeAsync(0);
    return answer;
  };
  w.fetch.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ok: true, url: URL_OK }) });
  expect(await save('18044190725', URL_OK)).toEqual({ ok: true, url: URL_OK });
  expect(w.fetch.mock.calls[0][0]).toBe('https://wystawiarka.vercel.app/api/extension/amazon-links');
  expect(JSON.parse(w.fetch.mock.calls[0][1].body)).toEqual({ id: '18044190725', url: URL_OK });
  w.fetch.mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: 'Oferta ma już link Amazon.' }) });
  expect(await save('18044190725', URL_OK)).toEqual({ error: 'Oferta ma już link Amazon.' });
  w.fetch.mockResolvedValueOnce({ ok: false, status: 401 });
  expect(await save('18044190725', URL_OK)).toEqual({ error: 'Zaloguj się do Wystawiarki w tej przeglądarce' });
  expect(await save('18044190725', 'https://example.com/dp/B0ABCDEFGH')).toBe('brak odpowiedzi');
  expect(await save('18044190725', URL_OK, 'https://example.com/')).toBe('brak odpowiedzi');
  expect(await save('1&x', URL_OK)).toBe('brak odpowiedzi');
  expect(w.fetch).toHaveBeenCalledTimes(3);
});

it('„Odśwież cenę” z zamówień czyta kartę i wysyła do Wystawiarki tylko pola ceny i dostawy', async () => {
  const w = loadWorker();
  const ROW = '8fb84087-e9ae-44ad-bf07-962d488d89f1';
  const refresh = async (row: unknown, url: unknown, from = 'https://salescenter.allegro.com/orders/1') => {
    let answer: unknown = 'brak odpowiedzi';
    for (const h of w.handlers) h({ type: 'wystawiarka-refresh-price', row, url }, { id: 'ext', frameId: 0, url: from }, (r) => { answer = r; });
    await vi.advanceTimersByTimeAsync(30_000);
    return answer;
  };
  w.sendMessage.mockResolvedValue({ title: 'Lampka', priceText: '59,99 zł', description: 'długi opis', photos: [{ preview: 'x' }], deliveryText: 'sobota, 19 grudnia', availabilityText: 'Na stanie' });
  w.fetch.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ok: true, price: 59.99 }) });
  expect(await refresh(ROW, URL_OK)).toEqual({ ok: true, price: 59.99 });
  const [url, init] = w.fetch.mock.calls[0];
  expect(url).toBe('https://wystawiarka.vercel.app/api/amazon/refresh');
  expect(JSON.parse(init.body)).toEqual({ offerId: ROW, product: { title: 'Lampka', priceText: '59,99 zł', deliveryText: 'sobota, 19 grudnia', availabilityText: 'Na stanie' } });
  expect(await refresh('zly', URL_OK)).toBe('brak odpowiedzi');
  expect(await refresh(ROW, 'https://example.com/dp/B0ABCDEFGH')).toBe('brak odpowiedzi');
  expect(await refresh(ROW, URL_OK, 'https://example.com/')).toBe('brak odpowiedzi');
  expect(w.fetch).toHaveBeenCalledTimes(1);
});

it('„Do koszyka” przekazuje liczbę sztuk z zamówienia (1–30, inaczej 1)', async () => {
  const w = loadWorker();
  const click = async (qty: unknown) => {
    for (const h of w.handlers) h({ type: 'wystawiarka-to-cart', url: URL_OK, qty }, { id: 'ext', frameId: 0, url: 'https://salescenter.allegro.com/orders', tab: { windowId: 7 } }, () => {});
    await vi.advanceTimersByTimeAsync(1_000);
    return (w.sendMessage.mock.lastCall?.[1] as { qty?: number } | undefined)?.qty;
  };
  w.sendMessage.mockResolvedValue({ ok: true });
  expect(await click(2)).toBe(2);
  expect(await click(500)).toBe(1);
  expect(await click('2')).toBe(1);
});

it('„Do koszyka” otwiera kartę produktu w oknie zamówień i prosi o kliknięcie tylko do pierwszej odpowiedzi', async () => {
  const w = loadWorker();
  const click = async (url: string, from = 'https://salescenter.allegro.com/orders') => {
    let answer: unknown;
    for (const h of w.handlers) h({ type: 'wystawiarka-to-cart', url }, { id: 'ext', frameId: 0, url: from, tab: { windowId: 7 } }, (r) => { answer = r; });
    await vi.advanceTimersByTimeAsync(20_000);
    return answer;
  };
  w.sendMessage.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('karta się wczytuje')).mockResolvedValueOnce({ ok: true });
  expect(await click(URL_OK)).toEqual({ ok: true });
  expect(w.opened).toEqual([{ url: URL_OK, windowId: 7, active: true }]);
  expect(w.sendMessage).toHaveBeenCalledTimes(3);
  expect(w.sendMessage.mock.calls[2][1]).toEqual({ type: 'wystawiarka-add-to-cart', asin: 'B0TEST0001', qty: 1, last: false });
  w.sendMessage.mockResolvedValue(null);
  expect(await click(URL_OK)).toEqual({ error: 'Amazon nie wczytał karty produktu.' });
  expect(w.sendMessage.mock.lastCall?.[1]).toMatchObject({ last: true });
  expect(await click('https://example.com/dp/B0TEST0001')).toEqual({ error: 'Nieprawidłowy link Amazon.' });
  expect(await click(URL_OK, 'https://example.com/')).toBeUndefined();
  expect(w.opened).toHaveLength(2);
});

it('seria odczytów korzysta z jednego zminimalizowanego okna, które zamyka się po bezczynności', async () => {
  const w = loadWorker();
  expect(await w.read(URL_OK)).toMatchObject({ title: 'Lampka' });
  expect(await w.read(URL_OK)).toMatchObject({ title: 'Lampka' });
  expect(w.created).toEqual([{ url: 'about:blank', incognito: false, focused: false, state: 'minimized' }]);
  const [win] = w.windows.keys();
  expect(w.opened.map((o) => o.windowId)).toEqual([win, win]);
  await vi.advanceTimersByTimeAsync(25_000);
  expect(w.windows.size).toBe(0);
  await w.read(URL_OK);
  expect(w.created).toHaveLength(2);
});

it('kartę bez ceny oddaje dopiero po pełnym wczytaniu i ponownym odczycie', async () => {
  const w = loadWorker();
  const bare = { title: 'Lampka', bullets: ['x'] };
  // Strona jeszcze się wczytuje: pierwszy odczyt bez ceny, kolejny już z ceną.
  w.sendMessage.mockImplementationOnce(async () => { w.loading.add([...w.tabs.keys()].at(-1)!); return bare; })
    .mockImplementationOnce(async () => { w.loading.clear(); return bare; })
    .mockResolvedValueOnce({ ...bare, priceText: '59,99 zł' });
  expect(await w.read(URL_OK)).toMatchObject({ priceText: '59,99 zł' });
  // Karta naprawdę bez ceny: po wczytaniu dwa odczyty i wynik bez ceny.
  w.sendMessage.mockReset().mockResolvedValue(bare);
  expect(await w.read(URL_OK)).toEqual(bare);
  expect(w.sendMessage).toHaveBeenCalledTimes(2);
  // „Obecnie niedostępny” nie wymaga czekania.
  w.sendMessage.mockReset().mockResolvedValue({ ...bare, availabilityText: 'Obecnie niedostępny.' });
  expect(await w.read(URL_OK)).toMatchObject({ availabilityText: 'Obecnie niedostępny.' });
  expect(w.sendMessage).toHaveBeenCalledTimes(1);
});

it('nie zamyka okna, w którym użytkownik ma swoją kartę', async () => {
  const w = loadWorker();
  await w.read(URL_OK);
  const [win] = w.windows.keys();
  w.tabs.set(1, { id: 1, windowId: win, url: 'https://example.com' });
  await vi.advanceTimersByTimeAsync(25_000);
  expect(w.windows.has(win)).toBe(true);
  expect([...w.tabs.keys()]).toEqual([1]);
});
