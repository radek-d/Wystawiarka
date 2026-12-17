// Termin dostawy z karty amazon.pl („piątek, 13 grudnia”, „13 – 16 grudnia”, „jutro”) i z innych sklepów (D32):
// „czw. 19 gru.”, „19.12”, „pojutrze”, „w czwartek”, „wysyłka w 24 h”, „dostawa w 2-3 dni”.

const MONTHS: Record<string, number> = {
  stycznia: 1, lutego: 2, marca: 3, kwietnia: 4, maja: 5, czerwca: 6,
  lipca: 7, sierpnia: 8, września: 9, października: 10, listopada: 11, grudnia: 12,
};

const MONTH_ABBR: Record<string, number> = { sty: 1, lut: 2, mar: 3, kwi: 4, maj: 5, cze: 6, lip: 7, sie: 8, wrz: 9, paź: 10, paz: 10, lis: 11, gru: 12 };
const monthOf = (word: string) => MONTHS[word] ?? (word.length <= 4 ? MONTH_ABBR[word] : undefined);

const TODAY = /(?<!\p{L})(dziś|dzisiaj|dzis)(?!\p{L})/iu;
const TOMORROW = /(?<!\p{L})jutro(?!\p{L})/iu;
const AFTER_TOMORROW = /(?<!\p{L})pojutrze(?!\p{L})/iu;
// Dzień tygodnia (getUTCDay): pełna nazwa w dowolnym przypadku albo skrót z kropką.
const WEEKDAYS: [RegExp, number][] = [
  [/(?<!\p{L})(poniedział\p{L}*|pon\.)/iu, 1], [/(?<!\p{L})(wtor\p{L}*|wt\.)/iu, 2], [/(?<!\p{L})(środ\p{L}*|sród\p{L}*|śr\.)/iu, 3],
  [/(?<!\p{L})(czwart\p{L}*|czw\.)/iu, 4], [/(?<!\p{L})(piąt\p{L}*|piat\p{L}*|pt\.)/iu, 5], [/(?<!\p{L})(sobot\p{L}*|sob\.)/iu, 6],
  [/(?<!\p{L})(niedziel\p{L}*|niedz\.|ndz\.)/iu, 0],
];
// „wysyłka w 24 h”, „dostawa w 2-3 dni robocze”; „zamów w ciągu 3 godz.” z Amazona to nie termin.
const DURATION = /(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?\s*(h|godz\p{L}*|dni|dzień|dnia)(?!\p{L})/u;

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);

/** Dzień roboczy (bez weekendów i świąt) po dodaniu n dni roboczych do daty RRRR-MM-DD. */
function addWorkdays(from: string, n: number): string {
  let t = Date.parse(from);
  for (let left = n; left > 0;) {
    t += 86_400_000;
    const d = new Date(t);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6 && !isPolishHoliday(d.toISOString().slice(0, 10))) left--;
  }
  return new Date(t).toISOString().slice(0, 10);
}

/** Data w Europe/Warsaw jako RRRR-MM-DD. */
export const warsawDate = (iso: string) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' });

/**
 * Najwcześniejsza data dostawy z tekstu amazon.pl jako RRRR-MM-DD albo null, gdy tekstu nie da się odczytać.
 * Przy zakresie („13 – 16 grudnia”) bierze początek. Rok z chwili odczytu, a styczeń odczytany w grudniu to kolejny rok.
 */
export function parseDeliveryDate(text: string | null | undefined, readAt: string): string | null {
  if (!text) return null;
  const s = text.toLowerCase().normalize('NFC');
  const [ry, rm, rd] = warsawDate(readAt).split('-').map(Number);
  const dated = (month: number, day: number, year?: number) => iso(year ?? (month < rm - 1 ? ry + 1 : ry), month, day);
  for (const m of s.matchAll(/(\d{1,2})\s*(?:[-–—]\s*\d{1,2}\s*)?(\p{L}+)/gu)) {
    const month = monthOf(m[2]);
    const day = Number(m[1]);
    if (!month || day < 1 || day > 31) continue;
    return dated(month, day);
  }
  for (const m of s.matchAll(/(?<![\d.,])(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?(?![\d,]|\.\d)/g)) {
    const [day, month] = [Number(m[1]), Number(m[2])];
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) return dated(month, day, m[3] ? Number(m[3]) : undefined);
  }
  const offset = AFTER_TOMORROW.test(s) ? 2 : TOMORROW.test(s) ? 1 : TODAY.test(s) ? 0 : null;
  if (offset !== null) return iso(ry, rm, rd + offset);
  const weekday = WEEKDAYS.find(([re]) => re.test(s))?.[1];
  if (weekday !== undefined) {
    const today = new Date(Date.UTC(ry, rm - 1, rd)).getUTCDay();
    return iso(ry, rm, rd + (((weekday - today + 7) % 7) || 7));
  }
  for (const part of s.replace(/zamów w ciągu[^|.]*/g, ' ').split('|')) {
    const m = part.match(DURATION);
    if (!m || /zwrot/.test(part)) continue;
    const n = Math.max(Number(m[1]), Number(m[2] ?? 0));
    const days = /^(h|godz)/.test(m[3]) ? Math.ceil(n / 24) : n;
    // „Dostawa w 2 dni” to termin u klienta, „wysyłka w 24 h” to czas do nadania, po którym jest jeszcze dzień przesyłki.
    const delivery = /dostaw|doręcz|u ciebie|otrzymasz/.test(part) && !/wysył|wysyl|nadan|realizac|wyślemy/.test(part);
    return addWorkdays(iso(ry, rm, rd), Math.max(1, days) + (delivery ? 0 : TRANSIT_WORKDAYS));
  }
  return null;
}

/** Najpóźniejsza data dostawy z tekstu amazon.pl („13 – 16 grudnia” to 16 grudnia) albo null. */
export function latestDeliveryDate(text: string | null | undefined, readAt: string): string | null {
  const withoutStart = (text ?? '').replace(/\d{1,2}\s*[-–—]\s*(?=\d{1,2}\s*\p{L})/gu, '');
  return withoutStart.split(/[-–—]/).map((part) => parseDeliveryDate(part, readAt)).filter((d) => d !== null).sort().at(-1) ?? null;
}

/** Różnica w dniach między dwiema datami RRRR-MM-DD. */
export const daysBetween = (a: string, b: string) => Math.round(Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000);

// Wartości czasu wysyłki, które przyjmuje Allegro (jak w ustawieniach konta).
export const ALLEGRO_HANDLING_HOURS = [24, 48, 72, 96, 120, 168, 240, 336, 504];

// Dostawa Smart po nadaniu: 1 dzień roboczy.
const TRANSIT_WORKDAYS = 1;

/** Dzień ustawowo wolny w Polsce (RRRR-MM-DD): stałe daty, Wigilia od 2025, poniedziałek wielkanocny i Boże Ciało. */
export function isPolishHoliday(iso: string): boolean {
  if (['01-01', '01-06', '05-01', '05-03', '08-15', '11-01', '11-11', '12-24', '12-25', '12-26'].includes(iso.slice(5))) return true;
  // Wielkanoc (algorytm Meeusa/Jonesa/Butchera).
  const y = Number(iso.slice(0, 4));
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const easter = Date.UTC(y, Math.floor((h + l - 7 * m + 114) / 31) - 1, ((h + l - 7 * m + 114) % 31) + 1);
  const t = Date.parse(iso);
  return t === easter + 86_400_000 || t === easter + 60 * 86_400_000;
}

/** Dni robocze (bez weekendów i świąt) po dniu from, aż do dnia to włącznie. */
function workdaysBetween(from: string, to: string): number {
  let n = 0;
  for (let t = Date.parse(from) + 86_400_000; t <= Date.parse(to); t += 86_400_000) {
    const iso = new Date(t).toISOString().slice(0, 10);
    const day = new Date(t).getUTCDay();
    if (day !== 0 && day !== 6 && !isPolishHoliday(iso)) n++;
  }
  return n;
}

/**
 * Czas wysyłki Allegro, przy którym data dostawy w Allegro wypada w dniu dostawy z Amazona (decyzja Tomka 17.12.2026,
 * zastępuje liczenie tej samej liczby dni z 11.12.2026). Allegro liczy czas wysyłki w dniach roboczych, a po nadaniu
 * dochodzi 1 dzień roboczy przesyłki. Najmniej 1 dzień; między wartościami Allegro (7, 10, 14, 21 dni) w górę,
 * żeby Allegro nie obiecało dostawy przed Amazonem.
 */
export function handlingTimeFor(deliveryDate: string, readAt: string): string {
  const wanted = Math.max(1, workdaysBetween(warsawDate(readAt), deliveryDate) - TRANSIT_WORKDAYS);
  const hours = ALLEGRO_HANDLING_HOURS.find((h) => h >= wanted * 24) ?? ALLEGRO_HANDLING_HOURS.at(-1)!;
  return `PT${hours}H`;
}

/** Czas wysyłki starej oferty z ostatniego udanego odczytu (wiersz offer_amazon). Po nieudanym odczycie termin jest niepewny, więc null. */
export const legacyHandling = (x: { delivery_date: string | null; price_read_at: string | null; error: string | null }) =>
  x.error || !x.delivery_date || !x.price_read_at ? null : handlingTimeFor(x.delivery_date, x.price_read_at);

/** „1 dzień”, „2 dni”… z czasu wysyłki Allegro (PT24H…). */
export function handlingLabel(h: string | null | undefined): string {
  const hours = Number(h?.match(/^PT(\d+)H$/)?.[1] ?? NaN);
  if (h === 'PT0S') return 'natychmiast';
  if (!Number.isFinite(hours)) return h ?? '—';
  const days = hours / 24;
  return days === 1 ? '1 dzień' : `${days} dni`;
}

/** „13 grudnia” z daty RRRR-MM-DD. */
export const deliveryDayLabel = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('pl-PL', { day: 'numeric', month: 'long', timeZone: 'Europe/Warsaw' });
