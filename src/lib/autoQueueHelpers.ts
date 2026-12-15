import type { AllegroParameter } from './allegroClient';
import { checkParam, extractEanFromParams, findEanParam, isValidGtin, mirrorEanToModelFields, normalizeGtin, type ParamValue } from './allegroParams';
import { normalizeAmazonUrl } from './amazonSource';

export type BatchAmazonUrl = { url: string; asin: string; marketplace: string };

/**
 * Parsuje wieloliniowy tekst z linkami Amazon, normalizuje je i deduplikuje po (marketplace + asin).
 * Puste linie są pomijane; linie niebędące poprawnym linkiem do produktu Amazon trafiają do `invalid`.
 */
export function parseBatchAmazonUrls(rawText: string): { valid: BatchAmazonUrl[]; invalid: string[] } {
  const valid: BatchAmazonUrl[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();

  for (const rawLine of rawText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const link = normalizeAmazonUrl(line);
    // Sprzedajemy tylko z amazon.pl (decyzja Tomka 11.12.2026).
    if (!link || link.marketplace !== 'amazon.pl') {
      invalid.push(line);
      continue;
    }
    const key = `${link.marketplace}:${link.asin}`;
    if (seen.has(key)) continue;
    seen.add(key);
    valid.push({ url: link.url, asin: link.asin, marketplace: link.marketplace });
  }

  return { valid, invalid };
}

const isEmpty = (v: unknown) => v == null || v === '' || (Array.isArray(v) && v.length === 0);

/** Uzupełnia tylko puste pola: to, co pracownik już wpisał w szkicu, ma pierwszeństwo przed danymi z automatu. */
export function fillEmpty(current: Record<string, unknown>, collected: Record<string, unknown>): Record<string, unknown> {
  return { ...current, ...Object.fromEntries(Object.entries(collected).filter(([k, v]) => isEmpty(current[k]) && !isEmpty(v))) };
}

/**
 * Aktualizuje lub usuwa parametr EAN/GTIN w tablicy parametrów szkicu, zachowując pozostałe parametry.
 * Pusty ciąg usuwa parametr EAN; niepoprawna długość lub cyfra kontrolna zwraca `{ ok: false, error }`.
 */
export function applyEanToParameters(
  params: ParamValue[],
  defs: AllegroParameter[],
  rawEan: string,
): { ok: true; parameters: ParamValue[]; ean: string } | { ok: false; error: string } {
  const eanDef = findEanParam(defs);
  const eanId = eanDef?.id ?? '225693';
  const rest = params.filter((p) => p.id !== eanId && p.id !== '225693');

  const trimmed = rawEan.trim();
  if (!trimmed) {
    return { ok: true, parameters: rest, ean: '' };
  }

  const ean = normalizeGtin(trimmed);
  if (!isValidGtin(ean)) {
    return { ok: false, error: 'Nieprawidłowy kod EAN/GTIN (wymagane 8, 12, 13 lub 14 cyfr z poprawną cyfrą kontrolną).' };
  }

  const prevEan = extractEanFromParams(params, defs);
  if (eanDef) {
    const checked = checkParam(eanDef, { value: ean });
    if (!checked.ok) return { ok: false, error: checked.error };
    return { ok: true, parameters: mirrorEanToModelFields([...rest, { ...checked.value, origin: 'user' }], defs, ean, prevEan), ean };
  }

  return { ok: true, parameters: mirrorEanToModelFields([...rest, { id: eanId, values: [ean], origin: 'user' }], defs, ean, prevEan), ean };
}

/** Frazy do szukania kategorii: cały tytuł i jego pierwsze trzy człony (długi tytuł z Amazon często nie pasuje w całości). */
export function titlePhrases(title: string): string[] {
  const parts = title.split(/[,;|()–—]|\s-\s/).map((p) => p.trim()).filter((p) => p.length >= 3).slice(0, 3);
  return [...new Set([title.trim(), ...parts])];
}
