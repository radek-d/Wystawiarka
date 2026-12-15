/**
 * Zwraca znormalizowany adres URL wyłącznie dla protokołu `https:` bez poświadczeń (`user:pass@`),
 * w przeciwnym razie `null` (odrzuca `javascript:`, `data:`, `http:`, puste i błędne ciągi).
 */
export function safeHttpsUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const u = new URL(trimmed);
    return u.protocol === 'https:' && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
}

/** Zdjęcia Allegro mają wersje rozmiarowe w ścieżce (/original/, /s128/, /s720/…); zwykły moduł, bo używa go też serwer. */
export const allegroImage = (url: string | null, size: 's128' | 's720') => url?.replace(/^(https:\/\/a\.allegroimg\.com\/)[^/]+\//, `$1${size}/`) ?? null;

/** Miniatura zdjęcia z Amazona (300 px, ~20 KB zamiast ~300 KB) — tylko do podglądu; do oferty idzie oryginał. */
export const amazonThumb = (url: string) => url.replace(/^(https:\/\/m\.media-amazon\.com\/images\/I\/[^./]+)(?:\.[^/]*)?\.(jpe?g|png|webp)$/i, '$1._AC_SL300_.$2');
