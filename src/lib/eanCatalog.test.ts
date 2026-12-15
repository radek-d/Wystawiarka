import { describe, expect, it } from 'vitest';
import { catalogErrorText, findEanConflict, storedEanConflict } from './eanCatalog';

const p = (categoryId: string) => ({ id: categoryId, name: 'POSZEWKA', category: 'Dom > Poszewki', categoryId });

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
