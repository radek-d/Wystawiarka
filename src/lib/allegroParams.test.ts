import { describe, expect, it } from 'vitest';
import type { AllegroParameter } from './allegroClient';
import {
  autoMatchParameters, checkParam, enforceFixedParameters, extractEanFromParams, findEanParam,
  fullyConfirmed, isValidGtin, missingRequired, normalizeGtin, normText, toAllegroParameters,
} from './allegroParams';
import { fieldsToFill } from './allegroParams';

const color: AllegroParameter = { id: '1', name: 'Kolor', type: 'dictionary', required: true, unit: null,
  dictionary: [{ id: '1_1', value: 'czarny' }, { id: '1_2', value: 'biały' }] };
const weight: AllegroParameter = { id: '2', name: 'Waga', type: 'float', required: false, unit: 'kg', restrictions: { min: 0, max: 50, precision: 2 } };
const count: AllegroParameter = { id: '3', name: 'Liczba sztuk', type: 'integer', required: true, unit: null, restrictions: { min: 1 } };
const model: AllegroParameter = { id: '4', name: 'Model', type: 'string', required: false, unit: null, restrictions: { maxLength: 5 } };

describe('checkParam', () => {
  it('akceptuje wartość ze słownika i odrzuca spoza', () => {
    expect(checkParam(color, { valueId: '1_2' })).toEqual({ ok: true, value: { id: '1', valuesIds: ['1_2'] } });
    expect(checkParam(color, { valueId: 'zielony' }).ok).toBe(false);
    expect(checkParam(color, { valueIds: ['1_1', '1_2'] }).ok).toBe(false);
  });
  it('sprawdza liczby, zakres i precyzję', () => {
    expect(checkParam(weight, { value: '1,25' })).toEqual({ ok: true, value: { id: '2', values: ['1.25'] } });
    expect(checkParam(weight, { value: '1,15' })).toEqual({ ok: true, value: { id: '2', values: ['1.15'] } });
    expect(checkParam(weight, { value: '19,99' })).toEqual({ ok: true, value: { id: '2', values: ['19.99'] } });
    expect(checkParam(weight, { value: '2,3' })).toEqual({ ok: true, value: { id: '2', values: ['2.3'] } });
    expect(checkParam(weight, { value: '1,155' }).ok).toBe(false);
    expect(checkParam(weight, { value: '51' }).ok).toBe(false);
    expect(checkParam(weight, { value: '1.234' }).ok).toBe(false);
    expect(checkParam(weight, { value: 'lekki' }).ok).toBe(false);
    expect(checkParam(count, { value: '2.5' }).ok).toBe(false);
    expect(checkParam(count, { value: '0' }).ok).toBe(false);
  });
  it('sprawdza długość tekstu', () => {
    expect(checkParam(model, { value: 'ABCDEF' }).ok).toBe(false);
    expect(checkParam(model, { value: 'X1' }).ok).toBe(true);
  });
});

describe('missingRequired / toAllegroParameters', () => {
  it('wskazuje brakujące wymagane pola', () => {
    expect(missingRequired([color, weight, count], [{ id: '1', valuesIds: ['1_1'] }]).map((d) => d.id)).toEqual(['3']);
  });
  it('buduje format Allegro', () => {
    expect(toAllegroParameters([{ id: '1', valuesIds: ['1_1'], origin: 'ai', source: 'x' }, { id: '2', values: ['1.5'] }]))
      .toEqual([{ id: '1', valuesIds: ['1_1'] }, { id: '2', values: ['1.5'] }]);
  });
});

describe('fullyConfirmed (parametry opcjonalne tylko przy pełnym potwierdzeniu)', () => {
  const facts = normText('Kolor: Czarny. Waga produktu: 1,25 kg. Wymiary 5 x 2,5 cm');
  it('przyjmuje wartość obecną w cytacie, który jest w danych produktu', () => {
    expect(fullyConfirmed(color, { valueId: '1_1', value: '', source: 'Kolor: Czarny' }, facts)).toBe(true);
    expect(fullyConfirmed(weight, { valueId: '', value: '1.25', source: 'Waga produktu: 1,25 kg' }, facts)).toBe(true);
  });
  it('odrzuca wartość spoza cytatu, cytat spoza danych i pusty cytat', () => {
    expect(fullyConfirmed(color, { valueId: '1_2', value: '', source: 'Kolor: Czarny' }, facts)).toBe(false);
    expect(fullyConfirmed(weight, { valueId: '', value: '2', source: 'Waga produktu: 2 kg' }, facts)).toBe(false);
    expect(fullyConfirmed(model, { valueId: '', value: 'ABC', source: '' }, facts)).toBe(false);
  });
  it('wymaga całego cytatu (min. 8 znaków), nie tylko jego początku', () => {
    expect(fullyConfirmed(color, { valueId: '1_1', value: '', source: 'Czarny' }, facts)).toBe(false);
    expect(fullyConfirmed(weight, { valueId: '', value: '1.25', source: 'Waga produktu: 1,25 kg, wodoodporna obudowa' }, facts)).toBe(false);
  });
  it('dopasowuje liczby w granicach liczby', () => {
    const f = normText('Moc 120 W, napięcie 12 V. Waga 1,12 kg. Pojemność 12.');
    const power: AllegroParameter = { id: '5', name: 'Moc', type: 'integer', required: true, unit: 'W' };
    expect(fullyConfirmed(power, { valueId: '', value: '12', source: 'Moc 120 W' }, f)).toBe(false);
    expect(fullyConfirmed(power, { valueId: '', value: '12', source: 'Waga 1,12 kg' }, f)).toBe(false);
    expect(fullyConfirmed(power, { valueId: '', value: '120', source: 'Moc 120 W' }, f)).toBe(true);
    expect(fullyConfirmed(power, { valueId: '', value: '12', source: 'napięcie 12 V' }, f)).toBe(true);
    expect(fullyConfirmed(power, { valueId: '', value: '12', source: 'Pojemność 12.' }, f)).toBe(true);
    expect(fullyConfirmed(weight, { valueId: '', value: '1,12', source: 'Waga 1,12 kg' }, f)).toBe(true);
  });
});

describe('GTIN / EAN helpers', () => {
  it('normalizuje i waliduje kody GTIN (8/12/13/14) wg GS1 modulo-10', () => {
    expect(normalizeGtin('590 1234-123457')).toBe('5901234123457');
    expect(isValidGtin('590 1234-123457')).toBe(true);
    expect(isValidGtin('5901234123458')).toBe(false);
    expect(isValidGtin('123')).toBe(false);
    expect(isValidGtin('96385074')).toBe(true); // GTIN-8
    expect(isValidGtin('036000291452')).toBe(true); // GTIN-12
    expect(isValidGtin('00012345600012')).toBe(true); // GTIN-14
  });

  it('znajduje parametr EAN po ID 225693 lub nazwie EAN/GTIN i wyciąga wartość', () => {
    const byId: AllegroParameter = { id: '225693', name: 'Kod', type: 'string', required: false, unit: null };
    const byName1: AllegroParameter = { id: '999', name: 'EAN (GTIN)', type: 'string', required: false, unit: null };
    const byName2: AllegroParameter = { id: '998', name: 'EAN', type: 'string', required: false, unit: null };
    const byName3: AllegroParameter = { id: '997', name: 'GTIN', type: 'string', required: false, unit: null };

    expect(findEanParam([color, byId])?.id).toBe('225693');
    expect(findEanParam([color, byName1])?.id).toBe('999');
    expect(findEanParam([color, byName2])?.id).toBe('998');
    expect(findEanParam([color, byName3])?.id).toBe('997');
    expect(findEanParam([color, weight])).toBeUndefined();

    expect(extractEanFromParams([{ id: '999', values: ['590 1234-123457'] }], [color, byName1])).toBe('5901234123457');
    expect(extractEanFromParams([{ id: '225693', values: ['5901234123457'] }])).toBe('5901234123457');
    expect(extractEanFromParams([], [color, byId])).toBe('');
  });
});

describe('autoMatchParameters: wiek dziecka z miesięcy Amazona', () => {
  const wiek: AllegroParameter = {
    id: '3475', name: 'Wiek dziecka', type: 'dictionary', required: true, unit: null,
    dictionary: [{ id: '3475_1', value: '0 +' }, { id: '3475_24', value: '6 m +' }, { id: '3475_35', value: '18 m +' }, { id: '3475_45', value: '3 lata +' }, { id: '3475_55', value: '5 lat +' }],
  };
  const minimalny: AllegroParameter = {
    id: '250062', name: 'Minimalny wiek dziecka', type: 'dictionary', required: true, unit: null,
    dictionary: [{ id: '250062_0', value: '0' }, { id: '250062_3', value: '3' }, { id: '250062_5', value: '5' }],
  };
  const run = (value: string, name = 'Minimalny wiek określony przez producenta (MIESIĄCE)') =>
    autoMatchParameters([wiek, minimalny], { brand: null, specs: [{ name, value }] }, []).filter((p) => p.id !== '11323' && p.id !== '248811');

  it('60 miesięcy to „5 lat +” i 5 lat, 36 miesięcy to „3 lata +” i 3', () => {
    expect(run('60.0').map((p) => p.valuesIds?.[0])).toEqual(['3475_55', '250062_5']);
    expect(run('36').map((p) => p.valuesIds?.[0])).toEqual(['3475_45', '250062_3']);
    expect(run('3 lata', 'Zalecany wiek').map((p) => p.valuesIds?.[0])).toEqual(['3475_45', '250062_3']);
  });

  it('18 miesięcy tylko w „Wiek dziecka”, bo w latach nie ma dokładnej wartości; bez jednostki nic', () => {
    expect(run('18').map((p) => p.valuesIds?.[0])).toEqual(['3475_35']);
    expect(run('5', 'Wiek')).toEqual([]);
  });
});

describe('autoMatchParameters & enforceFixedParameters', () => {
  const stan: AllegroParameter = {
    id: '11323', name: 'Stan', type: 'dictionary', required: true, unit: null,
    dictionary: [{ id: '11323_1', value: 'Nowy' }, { id: '11323_2', value: 'Używany' }],
  };
  const markaDict: AllegroParameter = {
    id: '248811', name: 'Marka', type: 'dictionary', required: true, unit: null,
    dictionary: [
      { id: '248811_1', value: 'Bosch' },
      { id: '248811_2', value: 'Makita' },
      { id: '248811_99', value: 'bez marki' },
    ],
  };
  const markaStr: AllegroParameter = {
    id: '248812', name: 'Marka', type: 'string', required: false, unit: null,
  };

  it('zawsze ustawia Stan -> Nowy i Marka -> bez marki (nawet gdy marka jest znana), dopasowując resztę ze specs', () => {
    const res = autoMatchParameters(
      [stan, markaDict, color, weight],
      {
        brand: 'Bosch',
        specs: [
          { name: 'Marka', value: 'Makita' },
          { name: 'Stan', value: 'Używany' },
          { name: 'Kolor', value: 'Czarny' },
          { name: 'Waga', value: '1,15 kg' },
        ],
      },
      [{ id: '1', valuesIds: ['1_2'], origin: 'user' }],
    );
    expect(res.find((p) => p.id === '11323')).toEqual({ id: '11323', valuesIds: ['11323_1'], origin: 'template' });
    expect(res.find((p) => p.id === '248811')).toEqual({ id: '248811', valuesIds: ['248811_99'], origin: 'template' });
    // Nie nadpisuje istniejącej wartości użytkownika dla Kolor
    expect(res.find((p) => p.id === '1')).toEqual({ id: '1', valuesIds: ['1_2'], origin: 'user' });
    // Dopasowuje wagę ze specs
    expect(res.find((p) => p.id === '2')).toEqual({ id: '2', values: ['1.15'], origin: 'template' });

    const strRes = autoMatchParameters([markaStr], { brand: 'Acme' }, []);
    expect(strRes).toEqual([{ id: '248812', values: ['bez marki'], origin: 'template' }]);
  });

  it('enforceFixedParameters ustawia opcjonalny Stan opakowania na „oryginalne”, także zamiast innej wartości', () => {
    const pack: AllegroParameter = { id: '229205', name: 'Stan opakowania', type: 'dictionary', required: false, unit: null,
      dictionary: [{ id: '229205_1', value: 'oryginalne' }, { id: '229205_2', value: 'otwarte' }] };
    expect(enforceFixedParameters([pack], [])).toEqual([{ id: '229205', valuesIds: ['229205_1'], origin: 'template' }]);
    expect(enforceFixedParameters([pack], [{ id: '229205', valuesIds: ['229205_2'], origin: 'ai' }])).toEqual([{ id: '229205', valuesIds: ['229205_1'], origin: 'template' }]);
  });

  it('enforceFixedParameters nadpisuje nawet istniejące wartości Stan i Marka na Nowy / bez marki', () => {
    const enforced = enforceFixedParameters(
      [stan, markaDict, color],
      [
        { id: '11323', valuesIds: ['11323_2'], origin: 'user' },
        { id: '248811', valuesIds: ['248811_1'], origin: 'ai' },
        { id: '1', valuesIds: ['1_1'], origin: 'user' },
      ],
    );
    expect(enforced.find((p) => p.id === '11323')).toEqual({ id: '11323', valuesIds: ['11323_1'], origin: 'template' });
    expect(enforced.find((p) => p.id === '248811')).toEqual({ id: '248811', valuesIds: ['248811_99'], origin: 'template' });
    expect(enforced.find((p) => p.id === '1')).toEqual({ id: '1', valuesIds: ['1_1'], origin: 'user' });
  });
});

describe('fieldsToFill', () => {
  it('pokazuje puste wymagane pola (także warunkowe) i te, o które upomniało się Allegro', () => {
    const def = (id: string, name: string, extra = {}) => ({ id, name, type: 'string', required: false, unit: null, ...extra });
    const defs = [def('1', 'Rodzaj', { required: true }), def('2', 'Kolor', { required: true, displayedIf: {} }), def('3', 'Zasilanie'), def('4', 'Waga'), def('5', 'Typ', { required: true })];
    const values = [{ id: '5', values: ['x'] }];
    expect(fieldsToFill(defs, values, null).map((d) => d.name)).toEqual(['Rodzaj', 'Kolor']);
    expect(fieldsToFill(defs, values, 'Nie można stworzyć produktu bez podania poprawnych wartości wszystkich parametrów wymaganych: [Rodzaj, Zasilanie, Typ]').map((d) => d.name))
      .toEqual(['Rodzaj', 'Kolor', 'Zasilanie']);
  });
});
