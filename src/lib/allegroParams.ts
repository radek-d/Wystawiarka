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
/** Wymagany przez Allegro: dla oferty albo dla produktu (Wystawiarka zawsze zgłasza nowy produkt, więc oba się liczą). */
export const isRequired = (d: AllegroParameter) => d.required || !!d.requiredForProduct;

export function missingRequired(defs: AllegroParameter[], values: ParamValue[]) {
  const have = new Set(values.filter((v) => v.valuesIds?.length || v.values?.some((x) => x.trim())).map((v) => v.id));
  return defs.filter((d) => isRequired(d) && !have.has(d.id));
}

/** Braki, z którymi Allegro na pewno odrzuci ofertę. Pola zależne od innych (displayedIf) pomijamy: mogą nie dotyczyć tego produktu. */
export const blockingMissing = (defs: AllegroParameter[], values: ParamValue[]) => missingRequired(defs, values).filter((d) => !d.displayedIf);

/** Puste pola do pokazania w szybkiej weryfikacji: wszystkie wymagane oraz te, o które Allegro upomniało się w ostatnim błędzie („… wymaganych: [A, B]”). */
export function fieldsToFill(defs: AllegroParameter[], values: ParamValue[], lastError: string | null): AllegroParameter[] {
  const named = new Set(lastError?.match(/wymaganych: \[([^\]]+)\]/)?.[1].split(', ') ?? []);
  return missingRequired(defs.map((d) => (named.has(d.name) ? { ...d, required: true, displayedIf: undefined } : d)), values);
}

/** Format pola parameters w żądaniu do Allegro. */
export const toAllegroParameters = (values: ParamValue[]) =>
  values.map(({ id, valuesIds, values: vals }) => (valuesIds?.length ? { id, valuesIds, ...(vals?.length ? { values: vals } : {}) } : { id, values: vals ?? [] }));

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

/**
 * Wymagane pola „Model” i „Kod producenta” wypełnia kodem EAN (decyzja Tomka, 11.12.2026).
 * Nadpisuje tylko puste pola albo te, w których był poprzedni EAN — wartości wpisanych ręcznie nie rusza.
 */
export function mirrorEanToModelFields(params: ParamValue[], defs: AllegroParameter[], ean: string, prevEan: string): ParamValue[] {
  if (!ean) return params;
  let out = params;
  for (const def of defs) {
    if (!isRequired(def) || !/^(model|kod producenta)$/i.test(def.name.trim())) continue;
    const cur = out.find((v) => v.id === def.id);
    const other = def.options?.ambiguousValueId;
    // Wartość wybrana ze słownika (np. przez AI z karty produktu) albo wpisana ręcznie zostaje.
    if (cur?.valuesIds?.some((id) => id !== other)) continue;
    const current = cur?.values?.[0]?.trim() ?? '';
    if (current && current !== prevEan) continue;
    let next: ParamValue | null = null;
    if (def.type === 'dictionary') {
      if (def.options?.customValuesEnabled && other) next = { id: def.id, valuesIds: [other], values: [ean], origin: 'user' };
    } else {
      const checked = checkParam(def, { value: ean });
      if (checked.ok) next = { ...checked.value, origin: 'user' };
    }
    if (next) out = [...out.filter((v) => v.id !== def.id), next];
  }
  return out;
}

export function extractEanFromParams(values: ParamValue[], defs?: AllegroParameter[]): string {
  const id = (defs ? findEanParam(defs)?.id : undefined) ?? '225693';
  const raw = values.find((v) => v.id === id)?.values?.[0] ?? '';
  return raw ? normalizeGtin(raw) : '';
}

// ---------- Stałe reguły parametrów: Stan = Nowy, Marka = bez marki, Stan opakowania = oryginalne ----------

export const isConditionParam = (def: AllegroParameter): boolean =>
  def.id === '11323' || /^stan$/i.test(def.name.trim());

export const isBrandParam = (def: AllegroParameter): boolean =>
  def.id === '248811' || /^marka$/i.test(def.name.trim());

export const isPackagingParam = (def: AllegroParameter): boolean =>
  def.id === '229205' || /^stan opakowania$/i.test(def.name.trim());

/** Zwraca wymuszoną wartość dla Stan („Nowy”), Marka („bez marki”) lub Stan opakowania („oryginalne”, także gdy opcjonalny), albo null. */
export function fixedParamValue(def: AllegroParameter): ParamValue | null {
  if (isPackagingParam(def)) {
    const original = def.dictionary?.find((d) => normText(d.value) === 'oryginalne');
    const checked = original ? checkParam(def, { valueId: original.id }) : null;
    return checked?.ok ? { ...checked.value, origin: 'template' } : null;
  }

  if (isConditionParam(def)) {
    if (def.type === 'dictionary') {
      const nowy = def.dictionary?.find((d) => normText(d.value) === 'nowy');
      if (nowy) {
        const checked = checkParam(def, { valueId: nowy.id });
        if (checked.ok) return { ...checked.value, origin: 'template' };
      }
      return null;
    }
    if (def.type === 'string') {
      const checked = checkParam(def, { value: 'Nowy' });
      if (checked.ok) return { ...checked.value, origin: 'template' };
    }
    return null;
  }

  if (isBrandParam(def)) {
    if (def.type === 'dictionary') {
      const noBrand = def.dictionary?.find((d) => normText(d.value) === 'bez marki');
      if (noBrand) {
        const checked = checkParam(def, { valueId: noBrand.id });
        if (checked.ok) return { ...checked.value, origin: 'template' };
      }
      if (def.options?.customValuesEnabled) {
        const r = def.restrictions ?? {};
        const val = 'bez marki';
        const okLen = (r.minLength === undefined || val.length >= r.minLength)
          && (r.maxLength === undefined || val.length <= r.maxLength);
        if (okLen) return { id: def.id, values: [val], origin: 'template' };
      }
      return null;
    }
    if (def.type === 'string') {
      const checked = checkParam(def, { value: 'bez marki' });
      if (checked.ok) return { ...checked.value, origin: 'template' };
    }
    return null;
  }

  return null;
}

/**
 * Wymusza na liście parametrów: Stan -> Nowy, Marka -> bez marki, Stan opakowania -> oryginalne (zawsze, niezależnie od danych źródłowych).
 */
export function enforceFixedParameters(defs: AllegroParameter[], values: ParamValue[]): ParamValue[] {
  const fixedById = new Map<string, ParamValue>();
  for (const def of defs) {
    const fixed = fixedParamValue(def);
    if (fixed) fixedById.set(def.id, fixed);
  }
  if (fixedById.size === 0) return values;

  const out: ParamValue[] = [];
  const seen = new Set<string>();
  for (const v of values) {
    const fixed = fixedById.get(v.id);
    if (fixed) {
      if (!seen.has(v.id)) {
        out.push(fixed);
        seen.add(v.id);
      }
    } else {
      out.push(v);
    }
  }
  for (const [id, fixed] of fixedById) {
    if (!seen.has(id)) out.push(fixed);
  }
  return out;
}

// ---------- Automatyczne dopasowanie parametrów ----------

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Wiek w miesiącach z tekstu: „60.0” przy nazwie z „(MIESIĄCE)”, „36 miesięcy”, „3 lata”, „od 5 lat”. Inaczej null. */
function ageInMonths(text: string, monthsByDefault: boolean): number | null {
  const m = text.match(/(\d+(?:[.,]\d+)?)\s*(m\b|mies|miesi|lat|lata|rok|year|month)?/i);
  if (!m) return null;
  const n = Number(m[1].replace(',', '.'));
  const unit = (m[2] ?? '').toLowerCase();
  const months = /^(m|mies|miesi|month)/.test(unit) ? n : /^(lat|rok|year)/.test(unit) ? n * 12 : monthsByDefault ? n : null;
  return months != null && Number.isInteger(months) ? months : null;
}

/**
 * Wiek dziecka z karty Amazon (np. „Minimalny wiek określony przez producenta (MIESIĄCE)”: „60.0”) w słowniku Allegro:
 * „Wiek dziecka” = „5 lat +” / „6 m +”, „Minimalny wiek dziecka” = „5” (lata). Tylko dokładna zgodność liczby miesięcy.
 */
function ageMatch(def: AllegroParameter, specs: { name: string; value: string }[]): string | null {
  if (def.type !== 'dictionary' || !/wiek/i.test(def.name) || !def.dictionary?.length) return null;
  const spec = specs.find((s) => /wiek|age/i.test(s.name) && !/maks|max/i.test(s.name));
  const months = spec ? ageInMonths(spec.value, /miesi|month/i.test(spec.name)) : null;
  if (months == null) return null;
  const yearsOnly = def.dictionary.every((d) => /^\d+$/.test(d.value.trim()));
  return def.dictionary.find((d) => {
    const v = d.value.trim();
    if (yearsOnly) return Number(v) * 12 === months;
    const dm = /^0\s*\+$/.test(v) ? 0 : ageInMonths(v, false);
    return dm === months;
  })?.id ?? null;
}

/**
 * Automatycznie uzupełnia parametry:
 * - Stan -> ZAWSZE „Nowy”
 * - Marka -> ZAWSZE „bez marki” (nawet gdy znana jest marka produktu)
 * - pozostałe dokładne dopasowania słownikowe/liczbowe z facts.specs (bez nadpisywania istniejących).
 */
export function autoMatchParameters(
  defs: AllegroParameter[],
  facts: ProductFacts,
  existing: ParamValue[],
): ParamValue[] {
  const result: ParamValue[] = enforceFixedParameters(defs, [...existing]);
  const filled = new Set(
    result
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
    // Stan i Marka są zarządzane wyłącznie przez enforceFixedParameters — nigdy ze specs/brand.
    if (isConditionParam(def) || isBrandParam(def)) continue;

    const age = ageMatch(def, facts.specs ?? []);
    if (age && addIfValid(def, { valueId: age })) continue;

    const name = def.name.trim();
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

