// Parametry kategorii Allegro: walidacja wartości (z formularza i z podpowiedzi Claude)
// oraz zamiana na format pola `parameters` oferty.
import type { AllegroParameter } from '@/lib/allegroClient';

export type ParamValue = { id: string; valuesIds?: string[]; values?: string[]; source?: string; origin?: 'user' | 'ai' | 'template' };

export type ParamCheck = { ok: true; value: ParamValue } | { ok: false; error: string };

const num = (s: string) => Number(s.replace(',', '.').replace(/\s/g, ''));

/** Sprawdza typ, słownik, jednostkę/zakres i liczbę wartości. Zwraca znormalizowaną wartość. */
export function checkParam(def: AllegroParameter, v: { valueId?: string | null; valueIds?: string[]; value?: string | null }): ParamCheck {
  const r = def.restrictions ?? {};
  if (def.type === 'dictionary') {
    const ids = v.valueIds ?? (v.valueId ? [v.valueId] : []);
    if (!ids.length) return { ok: false, error: 'Wybierz wartość z listy' };
    const allowed = new Set((def.dictionary ?? []).map((d) => d.id));
    const bad = ids.find((id) => !allowed.has(id));
    if (bad) return { ok: false, error: `Wartość spoza słownika Allegro (${bad})` };
    if (!r.multipleChoices && ids.length > 1) return { ok: false, error: 'Ten parametr przyjmuje jedną wartość' };
    return { ok: true, value: { id: def.id, valuesIds: ids } };
  }
  const raw = (v.value ?? '').trim();
  if (!raw) return { ok: false, error: 'Podaj wartość' };
  if (def.type === 'integer' || def.type === 'float') {
    const n = num(raw);
    if (!Number.isFinite(n)) return { ok: false, error: `Wartość musi być liczbą${def.unit ? ` (w ${def.unit})` : ''}` };
    if (def.type === 'integer' && !Number.isInteger(n)) return { ok: false, error: 'Wartość musi być liczbą całkowitą' };
    if (r.min !== undefined && n < r.min) return { ok: false, error: `Minimum to ${r.min}${def.unit ? ` ${def.unit}` : ''}` };
    if (r.max !== undefined && n > r.max) return { ok: false, error: `Maksimum to ${r.max}${def.unit ? ` ${def.unit}` : ''}` };
    if (def.type === 'float' && r.precision !== undefined && Math.round(n * 10 ** r.precision) !== n * 10 ** r.precision) {
      return { ok: false, error: `Maksymalnie ${r.precision} miejsca po przecinku` };
    }
    return { ok: true, value: { id: def.id, values: [String(n)] } };
  }
  if (r.minLength !== undefined && raw.length < r.minLength) return { ok: false, error: `Minimum ${r.minLength} znaków` };
  if (r.maxLength !== undefined && raw.length > r.maxLength) return { ok: false, error: `Maksimum ${r.maxLength} znaków` };
  return { ok: true, value: { id: def.id, values: [raw] } };
}

/** Wymagane parametry oferty bez wartości (warunkowe requiredIf pomijamy — sprawdzi je Allegro przy walidacji). */
export function missingRequired(defs: AllegroParameter[], values: ParamValue[]) {
  const have = new Set(values.filter((v) => v.valuesIds?.length || v.values?.some((x) => x.trim())).map((v) => v.id));
  return defs.filter((d) => d.required && !have.has(d.id));
}

/** Format pola parameters w żądaniu do Allegro. */
export const toAllegroParameters = (values: ParamValue[]) =>
  values.map(({ id, valuesIds, values: vals }) => (valuesIds?.length ? { id, valuesIds } : { id, values: vals ?? [] }));

export const normText = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

const MIN_QUOTE = 8; // krótszy cytat („12”, „tak”) pasuje do prawie każdych danych

/** Czy cały cytat (min. 8 znaków) jest w danych produktu i wartość występuje w cytacie. `facts` po normText. */
export function fullyConfirmed(def: AllegroParameter, s: { valueId: string; value: string; source: string }, facts: string) {
  const src = normText(s.source);
  if (src.length < MIN_QUOTE || !facts.includes(src)) return false;
  const shown = s.valueId ? def.dictionary?.find((d) => d.id === s.valueId)?.value ?? '' : s.value;
  const val = normText(shown);
  if (!val) return false;
  // Liczby porównujemy po cyfrach (12,5 = 12.5) i w granicach liczby: 12 nie pasuje do „120 W” ani „1.12”.
  if (/^[\d.,\s]+$/.test(val)) {
    const n = val.replace(/,/g, '.').replace(/\s/g, '').replace(/\./g, '\\.');
    return new RegExp(`(?<!\\d)(?<!\\d\\.)${n}(?!\\.?\\d)`).test(src.replace(/,/g, '.'));
  }
  return src.includes(val);
}

