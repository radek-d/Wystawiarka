// Parametry kategorii Allegro: walidacja wartości (z formularza i z podpowiedzi Claude)
// oraz zamiana na format pola `parameters` oferty.
import type { AllegroParameter } from '@/lib/allegroClient';
import type { ProductFacts } from '@/lib/offerContent';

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
    if (def.type === 'float' && r.precision !== undefined && Number(n.toFixed(r.precision)) !== n) {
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

// ---------- GTIN / EAN ----------

export const normalizeGtin = (raw: string): string => raw.replace(/[\s-]/g, '');

/** Walidacja kodów GTIN-8/12/13/14 (EAN/UPC) wg GS1 modulo-10. */
export function isValidGtin(raw: string): boolean {
  const digits = normalizeGtin(raw);
  if (!/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(digits)) return false;
  let sum = 0;
  for (let i = digits.length - 2, pos = 1; i >= 0; i--, pos++) {
    sum += (digits.charCodeAt(i) - 48) * (pos % 2 === 1 ? 3 : 1);
  }
  const check = (10 - (sum % 10)) % 10;
  return check === digits.charCodeAt(digits.length - 1) - 48;
}

export function findEanParam(defs: AllegroParameter[]): AllegroParameter | undefined {
  return defs.find((d) => d.id === '225693' || /^(ean|gtin)\b/i.test(d.name.trim()));
}

export function extractEanFromParams(values: ParamValue[], defs?: AllegroParameter[]): string {
  const id = (defs ? findEanParam(defs)?.id : undefined) ?? '225693';
  const raw = values.find((v) => v.id === id)?.values?.[0] ?? '';
  return raw ? normalizeGtin(raw) : '';
}

// ---------- Automatyczne dopasowanie parametrów ----------

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Automatycznie uzupełnia nieuzupełnione parametry: Stan -> Nowy, Marka z facts.brand
 * oraz dokładne dopasowania słownikowe/liczbowe z facts.specs (origin: 'template').
 * Istniejące wartości nie są nadpisywane.
 */
export function autoMatchParameters(
  defs: AllegroParameter[],
  facts: ProductFacts,
  existing: ParamValue[],
): ParamValue[] {
  const result: ParamValue[] = [...existing];
  const filled = new Set(
    existing
      .filter((v) => v.valuesIds?.length || v.values?.some((x) => x.trim()))
      .map((v) => v.id),
  );
  const specsByName = new Map<string, string>();
  for (const s of facts.specs ?? []) {
    const key = normText(s.name);
    if (key && !specsByName.has(key)) specsByName.set(key, s.value.trim());
  }

  const addIfValid = (def: AllegroParameter, input: { valueId?: string | null; value?: string | null }): boolean => {
    const checked = checkParam(def, input);
    if (!checked.ok) return false;
    result.push({ ...checked.value, origin: 'template' });
    filled.add(def.id);
    return true;
  };

  for (const def of defs) {
    if (filled.has(def.id)) continue;
    const name = def.name.trim();

    if (/^stan$/i.test(name) && def.type === 'dictionary') {
      const nowy = def.dictionary?.find((d) => normText(d.value) === 'nowy');
      if (nowy && addIfValid(def, { valueId: nowy.id })) continue;
    }

    if (/^marka$/i.test(name) && facts.brand?.trim()) {
      const brand = facts.brand.trim();
      const brandNorm = normText(brand);
      if (def.type === 'dictionary') {
        const match = def.dictionary?.find((d) => normText(d.value) === brandNorm);
        if (match && addIfValid(def, { valueId: match.id })) continue;
        if (def.options?.customValuesEnabled) {
          const r = def.restrictions ?? {};
          const okLen = (r.minLength === undefined || brand.length >= r.minLength)
            && (r.maxLength === undefined || brand.length <= r.maxLength);
          if (okLen) {
            result.push({ id: def.id, values: [brand], origin: 'template' });
            filled.add(def.id);
            continue;
          }
        }
      } else if (def.type === 'string' && addIfValid(def, { value: brand })) {
        continue;
      }
    }

    const specVal = specsByName.get(normText(name));
    if (!specVal) continue;
    if (def.type === 'dictionary') {
      const valNorm = normText(specVal);
      const match = def.dictionary?.find((d) => normText(d.value) === valNorm);
      if (match) addIfValid(def, { valueId: match.id });
    } else if (def.type === 'integer' || def.type === 'float') {
      const cleaned = def.unit
        ? specVal.replace(new RegExp(`\\s*${escapeRegExp(def.unit)}$`, 'i'), '').trim()
        : specVal;
      addIfValid(def, { value: cleaned });
    }
  }

  return result;
}

