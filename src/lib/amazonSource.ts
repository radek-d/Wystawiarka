// Import danych z linku Amazon (D5): normalizacja linku, odczyt karty produktu i parsowanie HTML.
// Amazon często blokuje żądania z serwerów — wtedy zwracamy BLOCKED, a kreator proponuje
// wtyczkę lub ręczne wklejenie danych.

export type AmazonLink = { marketplace: string; asin: string; url: string };

const HOST = /^(?:www\.|smile\.)?(amazon\.(?:pl|de|com|co\.uk|fr|it|es|nl|se|com\.be))$/i;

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
};

const decode = (s: string) =>
  s.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/[‎‏]/g, '').replace(/\s+/g, ' ').trim();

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

  const byline = decode(html.match(/id="bylineInfo"[^>]*>([\s\S]*?)<\/a>/)?.[1] ?? '');
  const brand = byline.replace(/^(Marka:|Brand:|Marke:|Odwiedź sklep|Visit the|Besuche den)\s*/i, '').replace(/\s*(Store|-Store|sklep)$/i, '').trim() || null;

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
  if (res.status === 404) throw new AmazonImportError('NOT_FOUND', 'Amazon nie ma tej karty produktu (404).');
  const html = await res.text();
  if (res.status === 503 || /validateCaptcha|api-services-support@amazon/i.test(html)) {
    throw new AmazonImportError('BLOCKED', 'Amazon zablokował automatyczny odczyt. Użyj wtyczki albo wklej dane ręcznie.');
  }
  const product = parseAmazonHtml(html, link);
  if (!product) throw new AmazonImportError('PARSE', 'Nie rozpoznano karty produktu. Wklej dane ręcznie.');
  return product;
}
