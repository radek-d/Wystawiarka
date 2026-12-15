import 'server-only';
// Sprawdzenia szkicu, które Allegro zrobiłoby dopiero przy tworzeniu oferty: wymagane parametry i EAN zajęty przez inny produkt.
import { productsByGtin, type AllegroParameter } from '@/lib/allegroClient';
import { blockingMissing, extractEanFromParams, isValidGtin, type ParamValue } from '@/lib/allegroParams';
import { findEanConflict, type EanConflict } from '@/lib/eanCatalog';

/** Wynik zapisywany w source_data. Brak odpowiedzi katalogu nie blokuje zapisu: kod sprawdzimy ponownie przed utworzeniem oferty. */
export async function draftChecks(accountId: string, categoryId: string | null, defs: AllegroParameter[], params: ParamValue[]): Promise<{ missingParams: string[]; eanConflict: EanConflict | null }> {
  const ean = extractEanFromParams(params, defs);
  const products = categoryId && isValidGtin(ean) ? await productsByGtin(accountId, ean).catch(() => []) : [];
  return { missingParams: blockingMissing(defs, params).map((d) => d.name), eanConflict: categoryId ? findEanConflict(products, ean, categoryId) : null };
}
