// Agent szukający produktów na amazon.pl: kolejność kandydatów i warunki, które musi spełnić karta.
// Strony otwiera wtyczka w oknie prywatnym. Tu nie ma dostępu do przeglądarki, więc całość da się przetestować.
import { z } from 'zod';
import { daysBetween, latestDeliveryDate, warsawDate } from './amazonDelivery';
import { blockedReason } from './blockedProducts';
import { ExtensionAmazonPayloadSchema, normalizeAmazonUrl, normalizeExtensionProduct } from './amazonSource';

export type AgentCriteria = { minRating: number; minReviews: number; maxDays: number };
export const DEFAULT_CRITERIA: AgentCriteria = { minRating: 4.3, minReviews: 10, maxDays: 3 };

/** Kolejka przyjmuje 30 linków naraz, a każda karta to osobne otwarcie strony, stąd limity. */
export const MAX_PHRASES = 5;
export const MAX_PER_PHRASE = 30;
const MAX_PAGES = 3;
/** Na jeden szukany produkt agent otwiera najwyżej tyle kart. */
const CARDS_PER_PRODUCT = 4;
const PAUSE_MS = 4000;
const MAX_FAILURES_IN_ROW = 3;
/** Najwięcej wariantów (kolor, rozmiar…) na produkt, tyle samo co w kolejce z linków. */
export const MAX_VARIANTS = 20;

const Text = z.string().max(300).nullable();
const Signals = { ratingText: Text, reviewsText: Text, boughtText: Text };
const PageSchema = z.union([
  z.object({ incognitoOff: z.literal(true) }),
  z.object({ blocked: z.boolean(), signedIn: z.boolean(), results: z.array(z.object({ asin: z.string().regex(/^[A-Z0-9]{10}$/), title: z.string().max(300), ...Signals })).max(100) }),
  z.object({ blocked: z.boolean(), signedIn: z.boolean(), product: ExtensionAmazonPayloadSchema.nullable(), ...Signals }),
]);
type Payload = z.infer<typeof ExtensionAmazonPayloadSchema>;

/** „4,5 z 5 gwiazdek” → 4.5 */
export function parseRating(text: string | null | undefined): number | null {
  const m = text?.match(/(\d(?:[.,]\d+)?)\s*(?:z|na|out of|\/)\s*5/i);
  return m ? Number(m[1].replace(',', '.')) : null;
}

/** „1 234 oceny” → 1234, „(1,2 tys.)” → 1200, „Kupiono ponad 100 razy w zeszłym miesiącu” → 100 */
export function parseCount(text: string | null | undefined): number | null {
  const m = text?.match(/(\d[\d\s.,]*)(tys|k(?!\p{L}))?/iu);
  if (!m) return null;
  const n = m[2] ? Number(m[1].replace(/\s/g, '').replace(',', '.')) * 1000 : Number(m[1].replace(/\D/g, ''));
  return Number.isFinite(n) ? Math.round(n) : null;
}

export const searchUrl = (phrase: string, page: number) =>
  // Sortowanie „Bestsellery”: sprzedaż jest ważna, a Amazon rzadko pokazuje jej liczbę.
  `https://www.amazon.pl/s?${new URLSearchParams({ k: phrase, s: 'exact-aware-popularity-rank', ...(page > 1 && { page: String(page) }) })}`;

/** Powód odrzucenia oceny albo null. Brak danych przy wyniku wyszukiwania nie odrzuca, rozstrzyga karta produktu. */
function ratingProblem(rating: number | null, reviews: number | null, c: AgentCriteria, strict: boolean): string | null {
  if (rating === null || reviews === null) return strict ? 'brak ocen' : null;
  if (rating < c.minRating) return 'za niska ocena';
  return reviews < c.minReviews ? 'za mało opinii' : null;
}

export type FoundProduct = {
  url: string; asin: string; title: string; payload: Payload;
  priceGross: number; rating: number; reviews: number; bought: number | null; deliveryDate: string;
};

/** Sprawdza kartę produktu: czy w ogóle takie wystawiamy, cena w zł, zdjęcia, ocena, liczba opinii i dostawa najpóźniej za maxDays dni. */
export function judgeProduct(asin: string, page: { product: Payload; ratingText: string | null; reviewsText: string | null; boughtText: string | null }, c: AgentCriteria, readAt: string): FoundProduct | string {
  const link = normalizeAmazonUrl(`https://www.amazon.pl/dp/${asin}`)!;
  const p = normalizeExtensionProduct(page.product, link, readAt);
  const blocked = blockedReason(p);
  if (blocked) return blocked;
  if (p.price === null || p.currency !== 'PLN') return 'brak ceny lub niedostępny';
  if (!p.images.length) return 'brak zdjęć';
  const [rating, reviews] = [parseRating(page.ratingText), parseCount(page.reviewsText)];
  const problem = ratingProblem(rating, reviews, c, true);
  if (problem) return problem;
  const deliveryDate = latestDeliveryDate(p.deliveryText, readAt);
  if (!deliveryDate) return 'brak terminu dostawy';
  if (daysBetween(warsawDate(readAt), deliveryDate) > c.maxDays) return 'za długa dostawa';
  return { url: link.url, asin, title: p.title, payload: page.product, priceGross: p.price, rating: rating!, reviews: reviews!, bought: parseCount(page.boughtText), deliveryDate };
}

/** Problem, przy którym dalsze szukanie nie ma sensu (CAPTCHA, brak zgody na okno prywatne, zalogowane konto). */
export class AgentStop extends Error {}

export type AgentSearch = {
  phrase: string; want: number; criteria: AgentCriteria;
  /** Ile wariantów każdego znalezionego produktu sprawdzić. Nie wliczają się do `want`. */
  maxVariants: number;
  /** Odczyt strony przez wtyczkę. */
  read: (url: string) => Promise<unknown>;
  /** Które z tych produktów już mamy (szkic, oferta albo Moja lista). */
  known: (asins: string[]) => Promise<string[]>;
  /** Numery już sprawdzone w tym uruchomieniu, wspólne dla wszystkich kategorii. */
  seen: Set<string>;
  onStep: (text: string) => void;
  /** Produkt i jego warianty, które też spełniają warunki. Produkt jest pierwszy. */
  onFound: (group: FoundProduct[]) => Promise<void> | void;
  onReject: (reason: string) => void;
  stopped: () => boolean;
  wait?: (ms: number) => Promise<void>;
  now?: () => string;
};

/** Szuka produktów dla jednej kategorii i zgłasza każdy pasujący, razem z wariantami, przez onFound. */
export async function searchCategory(o: AgentSearch): Promise<void> {
  const wait = o.wait ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = o.now ?? (() => new Date().toISOString());
  let opened = 0;

  async function read(url: string) {
    // Stała przerwa przed każdą stroną, żeby nie obciążać Amazona seriami zapytań.
    await wait(PAUSE_MS);
    const page = PageSchema.parse(await o.read(url));
    if ('incognitoOff' in page) throw new AgentStop('Wtyczka nie ma zgody na okno prywatne. Włącz w jej szczegółach „Zezwalaj w trybie incognito” i odśwież stronę.');
    if (page.blocked) throw new AgentStop('Amazon prosi o potwierdzenie, że to nie robot. Agent się zatrzymał. Spróbuj ponownie za kilka godzin.');
    if (page.signedIn) throw new AgentStop('W oknie prywatnym jest zalogowane konto Amazon. Wyloguj je i uruchom agenta ponownie.');
    return page;
  }

  let found = 0;
  let failures = 0;

  /** Otwiera kartę i zwraca produkt, jeśli spełnia warunki. Pojedynczy błąd odczytu nie przerywa szukania. */
  async function check(asin: string, boughtText: string | null, prefix = ''): Promise<FoundProduct | null> {
    o.seen.add(asin);
    try {
      const card = await read(`https://www.amazon.pl/dp/${asin}`);
      if (!('product' in card) || !card.product) throw new Error('Pusta karta produktu');
      failures = 0;
      const res = judgeProduct(asin, { ...card, product: card.product, boughtText: card.boughtText ?? boughtText }, o.criteria, now());
      if (typeof res !== 'string') return res;
      o.onReject(prefix + res);
    } catch (e) {
      if (e instanceof AgentStop) throw e;
      o.onReject(`${prefix}błąd odczytu karty`);
      if (++failures >= MAX_FAILURES_IN_ROW) throw new AgentStop(`Trzy karty z rzędu się nie otworzyły (${e instanceof z.ZodError ? 'nieznany układ strony' : e instanceof Error ? e.message : 'nieznany błąd'}). Agent się zatrzymał.`);
    }
    return null;
  }

  /** Dopisuje do grupy warianty jej pierwszego produktu, które spełniają te same warunki. */
  async function addVariants(group: FoundProduct[]) {
    const all = (group[0].payload.variants ?? []).filter((v) => !o.seen.has(v.asin));
    // Wszystkie warianty uznajemy za obejrzane, żeby te ponad limit nie wróciły z wyników jako osobne produkty.
    for (const v of all) o.seen.add(v.asin);
    if (!all.length || o.maxVariants < 1) return;
    const have = new Set(await o.known(all.map((v) => v.asin)));
    for (const v of all) if (have.has(v.asin)) o.onReject('wariant: już masz');
    const toCheck = all.filter((v) => !have.has(v.asin)).slice(0, o.maxVariants);
    for (const [i, v] of toCheck.entries()) {
      if (o.stopped()) return;
      o.onStep(`„${o.phrase}”: wariant ${i + 1} z ${toCheck.length}, ${v.label.slice(0, 60)}`);
      const res = await check(v.asin, null, 'wariant: ');
      if (res) group.push(res);
    }
  }

  for (let n = 1; n <= MAX_PAGES && found < o.want && !o.stopped(); n++) {
    o.onStep(`„${o.phrase}”: wyniki wyszukiwania, strona ${n}`);
    const page = await read(searchUrl(o.phrase, n));
    if (!('results' in page) || !page.results.length) break;
    const fresh = page.results.filter((r) => !o.seen.has(r.asin));
    const have = new Set(fresh.length ? await o.known(fresh.map((r) => r.asin)) : []);
    const queue = fresh
      .map((r) => ({ ...r, rating: parseRating(r.ratingText), reviews: parseCount(r.reviewsText), bought: parseCount(r.boughtText) }))
      .filter((r) => {
        const why = have.has(r.asin) ? 'już masz' : blockedReason(r) ?? ratingProblem(r.rating, r.reviews, o.criteria, false);
        if (why) { o.seen.add(r.asin); o.onReject(why); }
        return !why;
      })
      // Najpierw potwierdzona sprzedaż. Przy równej decyduje kolejność bestsellerów (sort jest stabilny).
      .sort((a, b) => (b.bought ?? 0) - (a.bought ?? 0));

    for (const r of queue) {
      if (found >= o.want || o.stopped()) return;
      // Wariant produktu wybranego wcześniej: został już sprawdzony razem z nim.
      if (o.seen.has(r.asin)) continue;
      if (opened >= o.want * CARDS_PER_PRODUCT) return;
      opened++;
      o.onStep(`„${o.phrase}”: znaleziono ${found} z ${o.want}, sprawdzam ${r.title.slice(0, 60)}`);
      const main = await check(r.asin, r.boughtText);
      if (!main) continue;
      found++;
      const group = [main];
      try {
        await addVariants(group);
      } finally {
        // Także po przerwaniu w trakcie wariantów: znaleziony produkt nie przepada.
        await o.onFound(group);
      }
    }
  }
}
