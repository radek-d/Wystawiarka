import { describe, expect, it } from 'vitest';
import { AgentStop, DEFAULT_CRITERIA, judgeProduct, parseCount, parseRating, searchCategory, searchUrl, type AgentSearch } from './amazonAgent';
import { latestDeliveryDate } from './amazonDelivery';

const NOW = '2026-12-15T10:00:00Z';
const A = (n: number) => `B0TEST000${n}`;
const card = (over: Record<string, unknown> = {}, product: Record<string, unknown> = {}) => ({
  blocked: false, signedIn: false, ratingText: '4,5 z 5 gwiazdek', reviewsText: '120 ocen', boughtText: null,
  product: { title: 'Lampka biurkowa LED', priceText: '89,99 zł', photos: ['https://m.media-amazon.com/images/I/81test123.jpg'], deliveryText: 'jutro, 16 grudnia', variants: [], ...product },
  ...over,
});
const hit = (n: number, over: Record<string, unknown> = {}) => ({ asin: A(n), title: `Lampka ${n}`, ratingText: '4,6 z 5 gwiazdek', reviewsText: '50', boughtText: null, ...over });
const results = (...r: unknown[]) => ({ blocked: false, signedIn: false, results: r });

async function run(pages: Record<string, unknown>, over: Partial<AgentSearch> = {}) {
  const opened: string[] = []; const found: string[] = []; const rejected: string[] = [];
  const error = await searchCategory({
    phrase: 'lampki', want: 10, maxVariants: 20, criteria: DEFAULT_CRITERIA, seen: new Set(), known: async () => [], stopped: () => false, wait: async () => {}, now: () => NOW, onStep: () => {},
    read: async (url) => {
      const key = url.includes('/dp/') ? url.slice(-10) : `s${new URL(url).searchParams.get('page') ?? 1}`;
      opened.push(key);
      if (!(key in pages)) { if (key.startsWith('s')) return results(); throw new Error('brak strony'); }
      return pages[key];
    },
    onFound: (g) => { found.push(g.map((p) => p.asin).join('+')); }, onReject: (r) => rejected.push(r), ...over,
  }).then(() => null, (e: unknown) => e);
  return { opened, found, rejected, error };
}

describe('odczyt liczb z Amazona', () => {
  it('ocena, liczba opinii i sprzedaż', () => {
    expect(parseRating('4,5 z 5 gwiazdek')).toBe(4.5);
    expect(parseRating('5,0 na 5 gwiazdek')).toBe(5);
    expect(parseRating(null)).toBeNull();
    expect(parseCount('1 234 oceny')).toBe(1234);
    expect(parseCount('(1.234)')).toBe(1234);
    expect(parseCount('1,2 tys.')).toBe(1200);
    expect(parseCount('Kupiono ponad 100 razy w zeszłym miesiącu')).toBe(100);
    expect(parseCount('brak')).toBeNull();
  });
  it('najpóźniejszy dzień dostawy z zakresu', () => {
    expect(latestDeliveryDate('13 - 16 grudnia', NOW)).toBe('2026-12-16');
    expect(latestDeliveryDate('30 grudnia - 2 stycznia', NOW)).toBe('2027-01-02');
    expect(latestDeliveryDate('jutro, 16 grudnia 07:00 - 11:00', NOW)).toBe('2026-12-16');
    expect(latestDeliveryDate(null, NOW)).toBeNull();
  });
  it('koduje frazę w adresie', () => {
    const u = new URL(searchUrl('lampki & kinkiety', 2));
    expect([u.hostname, u.pathname, u.searchParams.get('k'), u.searchParams.get('page')]).toEqual(['www.amazon.pl', '/s', 'lampki & kinkiety', '2']);
  });
});

describe('judgeProduct', () => {
  const judge = (over = {}, product = {}) => judgeProduct(A(1), card(over, product), DEFAULT_CRITERIA, NOW);
  it('przyjmuje produkt na granicy warunków', () => {
    expect(judge({ ratingText: '4,3 z 5', reviewsText: '10' }, { deliveryText: 'piątek, 18 grudnia' })).toMatchObject({ priceGross: 89.99, rating: 4.3, reviews: 10, deliveryDate: '2026-12-18' });
  });
  it.each([
    ['za niska ocena', { ratingText: '4,2 z 5' }, {}],
    ['za mało opinii', { reviewsText: '9' }, {}],
    ['brak ocen', { ratingText: null }, {}],
    ['za długa dostawa', {}, { deliveryText: 'sobota, 19 grudnia' }],
    ['za długa dostawa', {}, { deliveryText: '17 - 20 grudnia' }],
    ['brak terminu dostawy', {}, { deliveryText: null }],
    ['brak ceny lub niedostępny', {}, { priceText: null }],
    ['brak zdjęć', {}, { photos: [] }],
    ['LEGO', {}, { title: 'Klocki City 60312', brand: 'LEGO' }],
    ['kosmetyki', {}, { title: 'Krem do twarzy 50 ml' }],
  ])('odrzuca: %s', (reason, over, product) => expect(judge(over, product)).toBe(reason));
});

describe('searchCategory', () => {
  it('zaczyna od najlepiej sprzedających się, pomija posiadane i warianty, kończy na zadanej liczbie', async () => {
    const r = await run({
      s1: results(hit(1), hit(2, { boughtText: 'Kupiono ponad 50 w zeszłym miesiącu' }), hit(3, { boughtText: 'Kupiono ponad 500 w zeszłym miesiącu' }), hit(4), hit(5, { ratingText: '3,9 z 5 gwiazdek' }), hit(6)),
      [A(3)]: card({}, { variants: [{ asin: A(2), label: 'Czarny' }] }), [A(1)]: card(), [A(6)]: card(),
    }, { want: 2, maxVariants: 0, known: async () => [A(4)] });
    expect(r).toMatchObject({ error: null, found: [A(3), A(1)], opened: ['s1', A(3), A(1)] });
    expect(r.rejected.sort()).toEqual(['już masz', 'za niska ocena']);
  });
  it('dodaje warianty spełniające warunki, a pomija posiadane i z długą dostawą; nie liczą się do liczby produktów', async () => {
    const variants = [4, 5, 6, 7].map((n) => ({ asin: A(n), label: `Kolor ${n}` }));
    const r = await run({
      s1: results(hit(1), hit(4), hit(2)), [A(1)]: card({}, { variants }), [A(2)]: card(),
      [A(4)]: card(), [A(5)]: card({}, { deliveryText: 'sobota, 26 grudnia' }), [A(7)]: card({}, { variants: [{ asin: A(8), label: 'Inny' }] }),
    }, { want: 2, known: async (asins) => asins.filter((x) => x === A(6)) });
    expect(r).toMatchObject({ error: null, found: [`${A(1)}+${A(4)}+${A(7)}`, A(2)], opened: ['s1', A(1), A(4), A(5), A(7), A(2)] });
    expect(r.rejected.sort()).toEqual(['wariant: już masz', 'wariant: za długa dostawa']);
  });
  it('trzyma się limitu wariantów, a po CAPTCHA w trakcie oddaje to, co znalazł', async () => {
    const variants = [4, 5, 6].map((n) => ({ asin: A(n), label: `Kolor ${n}` }));
    const pages = { s1: results(hit(1)), [A(1)]: card({}, { variants }), [A(4)]: card(), [A(5)]: card({ blocked: true, product: null }) };
    expect(await run(pages, { want: 1, maxVariants: 1 })).toMatchObject({ error: null, found: [`${A(1)}+${A(4)}`], opened: ['s1', A(1), A(4)] });
    const r = await run(pages, { want: 1 });
    expect(r.error).toBeInstanceOf(AgentStop);
    expect(r.found).toEqual([`${A(1)}+${A(4)}`]);
  });
  it('przechodzi na kolejną stronę wyników i kończy, gdy wyników brak', async () => {
    const r = await run({ s1: results(hit(1)), [A(1)]: card(), s2: results(hit(1), hit(2)), [A(2)]: card() });
    expect(r).toMatchObject({ error: null, found: [A(1), A(2)], opened: ['s1', A(1), 's2', A(2), 's3'] });
  });
  it('zatrzymuje się przy CAPTCHA, zalogowanym koncie i braku zgody na okno prywatne', async () => {
    for (const bad of [card({ blocked: true, product: null }), card({ signedIn: true }), { incognitoOff: true }]) {
      const r = await run({ s1: results(hit(1), hit(2)), [A(1)]: bad, [A(2)]: card() });
      expect(r.error).toBeInstanceOf(AgentStop);
      expect(r).toMatchObject({ found: [], opened: ['s1', A(1)] });
    }
  });
  it('nie otwiera kart LEGO, kosmetyków i jedzenia', async () => {
    const r = await run({ s1: results(hit(1, { title: 'LEGO City 60312' }), hit(2, { title: 'Szampon do włosów' }), hit(3, { title: 'Kawa ziarnista 1 kg' }), hit(4)), [A(4)]: card() });
    expect(r).toMatchObject({ error: null, found: [A(4)], opened: ['s1', A(4), 's2'], rejected: ['LEGO', 'kosmetyki', 'jedzenie'] });
  });
  it('zatrzymuje się po trzech nieudanych kartach z rzędu', async () => {
    const r = await run({ s1: results(hit(1), hit(2), hit(3), hit(4)) });
    expect(r.error).toBeInstanceOf(AgentStop);
    expect(r.opened).toEqual(['s1', A(1), A(2), A(3)]);
  });
  it('nie otwiera więcej niż 4 karty na jeden szukany produkt', async () => {
    const late = card({}, { deliveryText: 'sobota, 26 grudnia' });
    const r = await run({ s1: results(...[1, 2, 3, 4, 5, 6].map((n) => hit(n))), ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [A(n), late])) }, { want: 1 });
    expect(r.opened).toHaveLength(5);
    expect(r.found).toEqual([]);
  });
});
