// Import danych z linku Amazon (D5): normalizacja linku, odczyt karty produktu i parsowanie HTML.
// Amazon często blokuje żądania z serwerów — wtedy zwracamy BLOCKED, a kreator proponuje
// wtyczkę lub ręczne wklejenie danych.
import { z } from 'zod';

export type AmazonLink = { marketplace: string; asin: string; url: string };

const HOST = /^(?:www\.|smile\.)?(amazon\.(?:pl|de|com|co\.uk|fr|it|es|nl|se|com\.be))$/i;
export const AMAZON_IMAGE_HOST_RE = /^(?:[a-z0-9-]+\.)?(?:media-amazon\.com|ssl-images-amazon\.com|images-amazon\.com)$/i;
const MAX_HTML_BYTES = 4 * 1024 * 1024;

export function normalizeAmazonUrl(raw: string): AmazonLink | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  const host = u.hostname.match(HOST)?.[1]?.toLowerCase();
  if (!host || !/^https?:$/.test(u.protocol)) return null;
  const asin = u.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d|product)\/([A-Z0-9]{10})(?:[/?]|$)/i)?.[1]?.toUpperCase();
  if (!asin) return null;
  return { marketplace: host, asin, url: `https://www.${host}/dp/${asin}` };
}

export type AmazonProduct = {
  link: AmazonLink;
  title: string;
  brand: string | null;
  bullets: string[];
  description: string;
  specs: { name: string; value: string }[];
  price: number | null;
  currency: string | null;
  images: string[];
  readAt: string;
  /** Tekst terminu dostawy z karty (tylko z wtyczki). */
  deliveryText?: string | null;
  /** Inne warianty tej samej karty (kolor, rozmiar…), tylko z wtyczki. */
  variants?: { asin: string; label: string }[];
};

const decode = (s: string) =>
  s.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => {
      const cp = Number(n);
      return cp >= 0x20 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff) ? String.fromCodePoint(cp) : '';
    })
    .replace(/[‎‏]/g, '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();

const cleanBrand = (raw: string) =>
  decode(raw)
    .replace(/^(Marka:|Brand:|Marke:|Odwiedź sklep|Visit the|Besuche den)\s*/i, '')
    .replace(/\s*(Store|-Store|sklep)$/i, '')
    .trim() || null;

function isAllowedAmazonImageUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return false;
  }
  return u.protocol === 'https:' && AMAZON_IMAGE_HOST_RE.test(u.hostname);
}

export const ExtensionAmazonPayloadSchema = z.object({
  title: z.string().min(1).max(1000),
  brand: z.string().max(300).nullable().optional(),
  bullets: z.array(z.string().max(1500)).max(50).optional(),
  description: z.string().max(20_000).optional(),
  specs: z.array(z.object({ name: z.string().max(300), value: z.string().max(1000) })).max(150).optional(),
  priceText: z.string().max(100).nullable().optional(),
  photos: z.array(z.string().max(1000)).max(60).optional(),
  url: z.string().max(2000).optional(),
  asin: z.string().max(20).optional(),
  deliveryText: z.string().max(300).nullable().optional(),
  availabilityText: z.string().max(300).nullable().optional(),
  variants: z.array(z.object({ asin: z.string().regex(/^[A-Z0-9]{10}$/), label: z.string().max(200) })).max(30).optional(),
});

export function normalizeExtensionProduct(
  raw: z.infer<typeof ExtensionAmazonPayloadSchema>,
  link: AmazonLink,
  readAt = new Date().toISOString(),
): AmazonProduct {
  const title = decode(raw.title);
  const brand = raw.brand ? cleanBrand(raw.brand) : null;
  const bullets = (raw.bullets ?? []).map(decode).filter((b) => b.length > 0).slice(0, 30);
  const description = decode(raw.description ?? '');
  const specs = (raw.specs ?? [])
    .map((s) => ({ name: decode(s.name), value: decode(s.value) }))
    .filter((s) => s.name && s.value)
    .slice(0, 100);
  const priced = raw.priceText ? parsePrice(raw.priceText) : null;
  const images = [...new Set((raw.photos ?? []).map((u) => u.trim()).filter(isAllowedAmazonImageUrl))].slice(0, 40);
  return {
    link,
    title,
    brand,
    bullets,
    description,
    specs,
    price: priced?.price ?? null,
    currency: priced?.currency ?? null,
    images,
    readAt,
    // undefined = wtyczka sprzed 2.9.2 (nie czyta terminu), null = karta bez terminu dostawy.
    deliveryText: raw.deliveryText === undefined ? undefined : raw.deliveryText ? decode(raw.deliveryText) : null,
    variants: raw.variants ?? [],
  };
}

/** Odczytuje treść odpowiedzi HTTP z twardym limitem bajtów (chroni pamięć przed złośliwym lub ogromnym strumieniem). */
export async function readBoundedBytes(res: Response, maxBytes: number): Promise<Buffer> {
  const lenHeader = res.headers.get('content-length');
  if (lenHeader) {
    const declared = Number(lenHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await res.body?.cancel().catch(() => {});
      throw new Error(`Odpowiedź przekracza limit ${maxBytes} bajtów`);
    }
  }
  if (!res.body) {
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) throw new Error(`Odpowiedź przekracza limit ${maxBytes} bajtów`);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error(`Odpowiedź przekracza limit ${maxBytes} bajtów`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

function between(html: string, startRe: RegExp, endMarker: string): string {
  const m = startRe.exec(html);
  if (!m) return '';
  const from = m.index + m[0].length;
  const to = html.indexOf(endMarker, from);
  return html.slice(from, to === -1 ? from + 20000 : to);
}

/** Parsuje cenę w formacie polskim/europejskim ("1 299,00 zł", "€12.99"). */
export function parsePrice(text: string): { price: number; currency: string } | null {
  const t = decode(text);
  const currency = /zł|PLN/i.test(t) ? 'PLN' : /€|EUR/i.test(t) ? 'EUR' : /£|GBP/.test(t) ? 'GBP' : /\$|USD/.test(t) ? 'USD' : null;
  const num = t.match(/\d[\d\s.,]*/)?.[0]?.replace(/\s/g, '');
  if (!currency || !num) return null;
  // Ostatni separator to część dziesiętna, jeśli po nim są dokładnie 2 cyfry.
  const m = num.match(/^(.*?)[.,](\d{2})$/);
  const value = m ? Number(`${m[1].replace(/[.,]/g, '')}.${m[2]}`) : Number(num.replace(/[.,]/g, ''));
  return Number.isFinite(value) && value > 0 ? { price: value, currency } : null;
}

export function parseAmazonHtml(html: string, link: AmazonLink, readAt = new Date().toISOString()): AmazonProduct | null {
  const title = decode(html.match(/id="productTitle"[^>]*>([\s\S]*?)<\/span>/)?.[1] ?? '');
  if (!title) return null;

  const byline = html.match(/id="bylineInfo"[^>]*>([\s\S]*?)<\/a>/)?.[1] ?? '';
  const brand = cleanBrand(byline);

  const bulletsBlock = between(html, /id="feature-bullets"/, '</ul>');
  const bullets = [...bulletsBlock.matchAll(/<span class="a-list-item"[^>]*>([\s\S]*?)<\/span>/g)]
    .map((m) => decode(m[1])).filter((b) => b.length > 3);

  const description = decode(between(html, /id="productDescription"[^>]*>/, '</div>'));

  const specs: { name: string; value: string }[] = [];
  for (const block of [between(html, /id="productOverview_feature_div"/, '</table>'), between(html, /id="productDetails_techSpec_section_1"/, '</table>')]) {
    for (const row of block.matchAll(/<tr[\s\S]*?<\/tr>/g)) {
      const cells = [...row[0].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map((c) => decode(c[1]));
      if (cells.length >= 2 && cells[0] && cells[1]) specs.push({ name: cells[0], value: cells[1] });
    }
  }

  const priceBlock = between(html, /id="corePrice(?:Display_desktop)?_feature_div"/, '</div>') || between(html, /id="apex_desktop"/, '</div>');
  const offscreen = priceBlock.match(/class="a-offscreen">([^<]+)</)?.[1];
  const priced = offscreen ? parsePrice(offscreen) : null;

  const images = [...new Set([...html.matchAll(/"hiRes":"(https:\/\/[^"]+)"/g)].map((m) => m[1]))];
  if (!images.length) {
    const landing = html.match(/id="landingImage"[^>]*data-old-hires="(https:[^"]+)"/)?.[1];
    if (landing) images.push(landing);
  }

  return {
    link, title, brand, bullets, description, specs,
    price: priced?.price ?? null, currency: priced?.currency ?? null,
    images: images.slice(0, 40), readAt,
  };
}

export class AmazonImportError extends Error {
  constructor(public code: 'INVALID_LINK' | 'BLOCKED' | 'NOT_FOUND' | 'NETWORK' | 'PARSE', message: string) {
    super(message);
  }
}

export async function fetchAmazonProduct(rawUrl: string): Promise<AmazonProduct> {
  const link = normalizeAmazonUrl(rawUrl);
  if (!link) throw new AmazonImportError('INVALID_LINK', 'To nie jest link do produktu Amazon (brak ASIN).');
  let res: Response;
  try {
    res = await fetch(link.url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36',
        'Accept-Language': 'pl-PL,pl;q=0.9,en;q=0.6',
        Accept: 'text/html,application/xhtml+xml',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(12_000),
      cache: 'no-store',
    });
  } catch {
    throw new AmazonImportError('NETWORK', 'Nie udało się połączyć z Amazon. Spróbuj ponownie albo użyj wtyczki.');
  }
  if (res.url) {
    let finalUrl: URL;
    try {
      finalUrl = new URL(res.url);
    } catch {
      throw new AmazonImportError('BLOCKED', 'Nieprawidłowe przekierowanie z Amazon.');
    }
    if (!/^https?:$/.test(finalUrl.protocol) || !HOST.test(finalUrl.hostname)) {
      throw new AmazonImportError('BLOCKED', 'Amazon przekierował na niedozwoloną domenę.');
    }
  }
  if (res.status === 404) throw new AmazonImportError('NOT_FOUND', 'Amazon nie ma tej karty produktu (404).');
  let html: string;
  try {
    html = (await readBoundedBytes(res, MAX_HTML_BYTES)).toString('utf8');
  } catch {
    throw new AmazonImportError('NETWORK', 'Nie udało się odczytać odpowiedzi z Amazon. Spróbuj ponownie albo użyj wtyczki.');
  }
  if (res.status === 503 || /validateCaptcha|api-services-support@amazon/i.test(html)) {
    throw new AmazonImportError('BLOCKED', 'Amazon zablokował automatyczny odczyt. Użyj wtyczki albo wklej dane ręcznie.');
  }
  const product = parseAmazonHtml(html, link);
  if (!product) throw new AmazonImportError('PARSE', 'Nie rozpoznano karty produktu. Wklej dane ręcznie.');
  return product;
}
