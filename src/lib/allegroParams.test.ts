import { describe, expect, it } from 'vitest';
import type { AllegroParameter } from './allegroClient';
import { checkParam, fullyConfirmed, missingRequired, normText, toAllegroParameters } from './allegroParams';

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
