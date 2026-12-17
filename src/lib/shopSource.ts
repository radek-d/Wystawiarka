// Link źródła zakupu oferty (D32): karta Amazon albo strona produktu w innym sklepie (Empik, Media Expert, Allegro, dowolny sklep).
// Cenę i dostawę z innych sklepów czyta wtyczka w przeglądarce, tak jak z Amazona.
import { normalizeAmazonUrl } from './amazonSource';

export type SourceLink = { url: string; shop: string; amazon: boolean };

// Parametry śledzące nie zmieniają produktu, a psują porównanie linków.
const TRACKING = /^(?:utm_\w+|gclid|gbraid|wbraid|fbclid|srsltid|msclkid|yclid|_gl|ref|refid|bi_\w+|ceneo\w*|ap_\w+)$/i;

export function normalizeSourceUrl(raw: string): SourceLink | null {
  const amazon = normalizeAmazonUrl(raw);
  if (amazon) return { url: amazon.url, shop: amazon.marketplace, amazon: true };
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  // Tylko zwykłe adresy sklepów: https, nazwa domeny (bez IP i portów), bez danych logowania. Amazon wyłącznie z /dp/ASIN.
  if (u.protocol !== 'https:' || u.username || u.password || u.port || !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(host)) return null;
  if (/(?:^|\.)amazon\.[a-z.]+$/.test(host) || host.endsWith('.vercel.app') || u.pathname === '/') return null;
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  u.hash = '';
  return { url: u.href, shop: host.replace(/^www\./, ''), amazon: false };
}

/** „empik.com”, „amazon.pl”… z zapisanego linku albo null. */
export const sourceShop = (url: string | null | undefined) => (url ? normalizeSourceUrl(url)?.shop ?? null : null);
