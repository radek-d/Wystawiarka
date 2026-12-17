// EAN a katalog Allegro. Kategoria szkicu wynika z tytułu, opisu i rodzaju produktu (decyzja Tomka z 15 grudnia 2026 r.),
// więc gdy EAN prowadzi do produktu z innej kategorii, błędny jest EAN. Kategorii nigdy nie zmieniamy na podstawie kodu.
export type CatalogProduct = { id: string; name: string; category: string; categoryId: string };
/** Zapis w source_data.eanConflict: dla którego kodu i kategorii szkicu stwierdzono konflikt. */
export type EanConflict = { ean: string; categoryId: string; product: string; productCategory: string };

/** Konflikt, gdy kod ma produkt w katalogu, ale żaden nie jest z kategorii szkicu. Produkt z tej samej kategorii Allegro może połączyć z ofertą. */
export function findEanConflict(products: CatalogProduct[], ean: string, categoryId: string): EanConflict | null {
  if (!ean || !products.length || products.some((p) => p.categoryId === categoryId)) return null;
  return { ean, categoryId, product: products[0].name, productCategory: products[0].category };
}

/** Konflikt zapisany w szkicu, o ile dotyczy obecnego kodu i obecnej kategorii. */
export function storedEanConflict(sourceData: unknown, ean: string, categoryId: string | null): EanConflict | null {
  const c = (sourceData as { eanConflict?: EanConflict | null } | null)?.eanConflict;
  return c && ean && c.ean === ean && c.categoryId === categoryId ? c : null;
}

const FIX = 'Kategoria szkicu zostaje bez zmian. Wpisz EAN swojego produktu.';

export const eanConflictText = (c: EanConflict) =>
  `EAN ${c.ean} należy w katalogu Allegro do innego produktu: „${c.product}” (${c.productCategory}). ${FIX}`;

type CatalogError = { code?: string; metadata?: Record<string, string | undefined> | null };

/** Produkt z katalogu Allegro, z którym Allegro połączyło ofertę, z jego kodami EAN. */
export type MatchedProduct = { id: string; name: string; category: string; gtins: string[] };

/** Ten sam kod EAN/GTIN mimo zer wiodących (194735024353 = 0194735024353). */
export const sameGtin = (a: string, b: string) => !!a && !!b && a.replace(/^0+/, '') === b.replace(/^0+/, '');

const mismatch = (details: unknown) =>
  Array.isArray(details) ? (details as CatalogError[]).find((x) => x?.code === 'CATEGORY_MISMATCH' || x?.code === 'PARAMETER_MISMATCH') : undefined;

/** Numer produktu, który Allegro rozpoznało przy odmowie (metadata.existingProductId albo productId). */
export function matchedProductId(details: unknown): string | null {
  const m = mismatch(details)?.metadata;
  return m?.existingProductId ?? m?.productId ?? null;
}

/**
 * Po czym Allegro połączyło ofertę z produktem: ten sam EAN, inny EAN (zdjęcia lub nazwa) albo nowy produkt z naszych danych.
 * Allegro nie podaje powodu wprost, więc porównujemy EAN szkicu z kodami rozpoznanego produktu.
 */
export function matchKind(ean: string, p: MatchedProduct, ourTitle: string): 'ean' | 'photos' | 'new' {
  if (ean && p.gtins.some((g) => sameGtin(g, ean))) return p.name.trim().toUpperCase() === ourTitle.trim().toUpperCase() ? 'new' : 'ean';
  return 'photos';
}

export const matchText = (kind: 'ean' | 'photos' | 'new', p: MatchedProduct, ean: string) =>
  kind === 'new' ? 'Allegro utworzyło nowy produkt w katalogu z danych szkicu.'
    : kind === 'ean' ? `Połączono z produktem z katalogu po EAN ${ean}: „${p.name}”.`
    : `Allegro połączyło ofertę po zdjęciach lub nazwie, nie po EAN: „${p.name}”${p.gtins.length ? ` (EAN ${p.gtins[0]})` : ''}${ean ? `, a EAN szkicu to ${ean}` : ''}. Sprawdź, czy to ten sam produkt.`;

/**
 * Odmowa Allegro z powodu istniejącego produktu. Gdy znamy rozpoznany produkt i jego EAN jest inny niż w szkicu,
 * Allegro połączyło ofertę po zdjęciach lub nazwie: zmiana EAN nic nie da. Inaczej wskazujemy kod do poprawy.
 */
export function catalogErrorText(details: unknown, ean: string, matched?: MatchedProduct | null): string | null {
  const e = mismatch(details);
  if (!e) return null;
  const m = e.metadata ?? {};
  if (matched && !(ean && matched.gtins.some((g) => sameGtin(g, ean)))) {
    const cat = m.existingCategoryName ?? matched.category;
    return `Allegro połączyło ofertę po zdjęciach lub nazwie (nie po EAN) z produktem „${matched.name}”${cat ? ` z kategorii „${cat}”` : ''}`
      + `${matched.gtins.length ? `, EAN ${matched.gtins[0]}` : ''}.${ean ? ` EAN szkicu ${ean} jest inny, więc jego zmiana nie pomoże.` : ''}`
      + ` Jeśli to ten sam produkt, zmień kategorię${cat ? ` na „${cat}”` : ''}. Jeśli inny, podmień zdjęcia (zwłaszcza pierwsze) i popraw tytuł.`;
  }
  const what = ean ? `EAN ${ean} należy w katalogu Allegro do innego produktu` : 'Allegro uznało ofertę za inny produkt ze swojego katalogu';
  const fix = ean ? FIX : 'Kategoria szkicu zostaje bez zmian. Sprawdź kod producenta i model.';
  if (e.code === 'CATEGORY_MISMATCH') return `${what}${m.existingCategoryName ? ` (kategoria „${m.existingCategoryName}”)` : ''}. ${fix}`;
  return `${what}${m.parameterName ? `: ma „${m.parameterName}” = „${m.expectedParameterValue ?? '?'}”, a w szkicu jest „${m.currentParameterValue ?? '?'}”` : ''}. ${fix}`;
}
