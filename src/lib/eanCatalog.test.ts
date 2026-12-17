import { describe, expect, it } from 'vitest';
import { catalogErrorText, findEanConflict, matchedProductId, matchKind, storedEanConflict } from './eanCatalog';

const p = (categoryId: string) => ({ id: categoryId, name: 'POSZEWKA', category: 'Dom > Poszewki', categoryId });

describe('po czym Allegro połączyło ofertę z produktem', () => {
  // Prawdziwa odmowa ze szkicu syrenki: trzy różne EAN-y, za każdym razem ten sam rozpoznany produkt.
  const details = [{ code: 'CATEGORY_MISMATCH', metadata: { existingProductId: '84bb23f2', existingCategoryName: 'Lalki modowe', requestedCategoryName: 'Lalki z bajek' } }];
  const syrenka = { id: '84bb23f2', name: 'LALKA SYRENKA ŚWIECĄCY OGON EFEKTY ŚWIETLNE DO WODY OD 3 LAT', category: 'Lalki modowe', gtins: ['5907995324225'] };

  it('inny EAN niż rozpoznanego produktu: zdjęcia lub nazwa, a nie EAN', () => {
    expect(matchedProductId(details)).toBe('84bb23f2');
    const msg = catalogErrorText(details, '4893224225467', syrenka)!;
    expect(msg).toMatch(/po zdjęciach lub nazwie \(nie po EAN\)/);
    expect(msg).toMatch(/EAN 5907995324225/);
    expect(msg).toMatch(/zmiana nie pomoże/);
    expect(msg).toMatch(/zmień kategorię na „Lalki modowe”/);
  });
  it('ten sam EAN (także z zerem wiodącym): błąd EAN jak dotąd', () => {
    expect(catalogErrorText(details, '05907995324225', syrenka)).toMatch(/^EAN 05907995324225 należy w katalogu Allegro do innego produktu/);
    expect(catalogErrorText(details, '4893224225467')).toMatch(/^EAN 4893224225467 należy/);
  });
  it('rodzaj połączenia po utworzeniu oferty', () => {
    expect(matchKind('5907995324225', syrenka, 'LALKA SYRENKA ŚWIECĄCY OGON DLA DZIECI')).toBe('ean');
    expect(matchKind('4893224225467', syrenka, 'LALKA SYRENKA ŚWIECĄCY OGON DLA DZIECI')).toBe('photos');
    expect(matchKind('5907995324225', syrenka, syrenka.name)).toBe('new');
  });
});

describe('EAN a katalog Allegro', () => {
  it('konflikt tylko wtedy, gdy kod prowadzi wyłącznie do innych kategorii', () => {
    expect(findEanConflict([p('15996')], '5907400625299', '258182')).toMatchObject({ ean: '5907400625299', productCategory: 'Dom > Poszewki' });
    expect(findEanConflict([p('15996'), p('258182')], '5907400625299', '258182')).toBeNull();
    expect(findEanConflict([], '5907400625299', '258182')).toBeNull();
  });

  it('zapisany konflikt przestaje obowiązywać po zmianie kodu lub kategorii', () => {
    const source = { eanConflict: findEanConflict([p('15996')], '5907400625299', '258182') };
    expect(storedEanConflict(source, '5907400625299', '258182')).not.toBeNull();
    expect(storedEanConflict(source, '5907975957269', '258182')).toBeNull();
    expect(storedEanConflict(source, '5907400625299', '15996')).toBeNull();
    expect(storedEanConflict(null, '', null)).toBeNull();
  });

  it('odmowa Allegro wskazuje EAN do poprawy i nigdy nie radzi zmiany kategorii', () => {
    const text = catalogErrorText([{ code: 'CATEGORY_MISMATCH', metadata: { existingCategoryId: '15996', existingCategoryName: 'Poszewki' } }], '5907400625299')!;
    expect(text).toContain('EAN 5907400625299');
    expect(text).toContain('Kategoria szkicu zostaje bez zmian');
    expect(text).not.toMatch(/zmień kategorię/i);
    expect(catalogErrorText([{ code: 'PARAMETER_MISMATCH', metadata: { parameterName: 'Model', expectedParameterValue: 'A1', currentParameterValue: 'B2' } }], '5907400625299')).toContain('„Model” = „A1”');
    expect(catalogErrorText([{ code: 'ProductValidationException' }], '1')).toBeNull();
    expect(catalogErrorText(null, '1')).toBeNull();
  });
});
