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

/** Odmowa Allegro z powodu istniejącego produktu. Allegro radzi zmienić kategorię lub parametr na cudze; my wskazujemy kod do poprawy. */
export function catalogErrorText(details: unknown, ean: string): string | null {
  const e = Array.isArray(details) ? (details as CatalogError[]).find((x) => x?.code === 'CATEGORY_MISMATCH' || x?.code === 'PARAMETER_MISMATCH') : undefined;
  if (!e) return null;
  const m = e.metadata ?? {};
  const what = ean ? `EAN ${ean} należy w katalogu Allegro do innego produktu` : 'Allegro uznało ofertę za inny produkt ze swojego katalogu';
  const fix = ean ? FIX : 'Kategoria szkicu zostaje bez zmian. Sprawdź kod producenta i model.';
  if (e.code === 'CATEGORY_MISMATCH') return `${what}${m.existingCategoryName ? ` (kategoria „${m.existingCategoryName}”)` : ''}. ${fix}`;
  return `${what}${m.parameterName ? `: ma „${m.parameterName}” = „${m.expectedParameterValue ?? '?'}”, a w szkicu jest „${m.currentParameterValue ?? '?'}”` : ''}. ${fix}`;
}
