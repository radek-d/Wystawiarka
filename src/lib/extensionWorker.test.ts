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
  const addTab = (url: string, windowId: number) => { const t = { id: next++, windowId, url }; tabs.set(t.id, t); return t; };
  const event = { addListener: () => {} };
  const fetch = vi.fn();
  const sendMessage = vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => ({ title: 'Lampka', bullets: ['x'] }));
  const chrome = {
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
  return { read, handlers, fetch, sendMessage, opened, created, tabs, windows };
}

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
  expect(w.sendMessage.mock.calls[2][1]).toEqual({ type: 'wystawiarka-add-to-cart', asin: 'B0TEST0001', last: false });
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

it('nie zamyka okna, w którym użytkownik ma swoją kartę', async () => {
  const w = loadWorker();
  await w.read(URL_OK);
  const [win] = w.windows.keys();
  w.tabs.set(1, { id: 1, windowId: win, url: 'https://example.com' });
  await vi.advanceTimersByTimeAsync(25_000);
  expect(w.windows.has(win)).toBe(true);
  expect([...w.tabs.keys()]).toEqual([1]);
});
