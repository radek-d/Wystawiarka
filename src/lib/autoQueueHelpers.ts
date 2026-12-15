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

/** Wpisuje parametry z szybkiej weryfikacji (`value`: ID ze słownika albo tekst). Błędne pomija i zwraca ich opis. EAN ma osobną ścieżkę z kontrolą kodu. */
export function applyParamInputs(
  params: ParamValue[],
  defs: AllegroParameter[],
  inputs: { id: string; value: string }[],
): { parameters: ParamValue[]; errors: Record<string, string> } {
  const eanId = findEanParam(defs)?.id;
  const errors: Record<string, string> = {};
  let parameters = params;
  for (const { id, value } of inputs) {
    const def = defs.find((d) => d.id === id && d.id !== eanId);
    if (!def) { errors[id] = 'Tego parametru nie ma w kategorii szkicu'; continue; }
    const checked = checkParam(def, def.type === 'dictionary' ? { valueId: value } : { value });
    if (!checked.ok) { errors[id] = checked.error; continue; }
    parameters = [...parameters.filter((p) => p.id !== id), { ...checked.value, origin: 'user' }];
  }
  return { parameters, errors };
}

export type AutoQueueMeta = {
  state: 'queued' | 'running' | 'ready' | 'error';
  step: string;
  error?: string | null;
  updatedAt?: string;
  /** Wariant karty dodany przez automat: przy wznowieniu nie szuka kolejnych wariantów. */
  variant?: boolean;
};

/** Po tylu minutach bez nowego kroku uznajemy, że karta przeglądarki z kolejką została zamknięta (najdłuższy krok, opis AI, trwa do 5 minut). */
export const QUEUE_STALE_MS = 6 * 60_000;
/** Starszych pozycji nie wznawiamy samoczynnie, żeby po długiej przerwie nie zużywać limitu AI na zapomniane linki. */
export const QUEUE_RESUME_MAX_MS = 7 * 86_400_000;

/** Czy kolejka może sama wznowić ten szkic: czeka na swoją kolej albo przerwał się w trakcie. Błędy i ręcznie zatrzymane czekają na „Ponów”. */
export function canResume(aq: AutoQueueMeta | null, now: number): boolean {
  const age = now - Date.parse(aq?.updatedAt ?? '');
  if (!aq || Number.isNaN(age) || age > QUEUE_RESUME_MAX_MS) return false;
  return aq.state === 'queued' || (aq.state === 'running' && age > QUEUE_STALE_MS);
}

/** Stan automatu zapisany w szkicu (source_data.autoQueue). */
export function parseAutoQueue(sourceData: unknown): AutoQueueMeta | null {
  if (!sourceData || typeof sourceData !== 'object' || Array.isArray(sourceData)) return null;
  const aq = (sourceData as Record<string, unknown>).autoQueue;
  if (!aq || typeof aq !== 'object' || Array.isArray(aq)) return null;
  const obj = aq as Record<string, unknown>;
  const state = obj.state;
  if (state !== 'queued' && state !== 'running' && state !== 'ready' && state !== 'error') return null;
  const step = typeof obj.step === 'string' ? obj.step : '';
  const error = typeof obj.error === 'string' ? obj.error : null;
  const updatedAt = typeof obj.updatedAt === 'string' ? obj.updatedAt : undefined;
  return { state, step, error, updatedAt, ...(obj.variant === true ? { variant: true } : {}) };
}

/** Frazy do szukania kategorii: cały tytuł i jego pierwsze trzy człony (długi tytuł z Amazon często nie pasuje w całości). */
export function titlePhrases(title: string): string[] {
  const parts = title.split(/[,;|()–—]|\s-\s/).map((p) => p.trim()).filter((p) => p.length >= 3).slice(0, 3);
  return [...new Set([title.trim(), ...parts])];
}
