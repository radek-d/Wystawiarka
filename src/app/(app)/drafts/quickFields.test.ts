import { describe, expect, it } from 'vitest';
import type { AllegroParameter } from '../../../lib/allegroClient';
import type { ParamValue } from '../../../lib/allegroParams';
import { applyEanToParameters, applyParamInputs, parseBatchAmazonUrls } from '../../../lib/autoQueueHelpers';

const colorDef: AllegroParameter = {
  id: '1',
  name: 'Kolor',
  type: 'dictionary',
  required: true,
  unit: null,
  dictionary: [{ id: '1_1', value: 'czarny' }],
};

const eanByIdDef: AllegroParameter = {
  id: '225693',
  name: 'EAN (GTIN)',
  type: 'string',
  required: false,
  unit: null,
  restrictions: { minLength: 8, maxLength: 14 },
};

const eanByNameDef: AllegroParameter = {
  id: '999001',
  name: 'EAN (GTIN)',
  type: 'string',
  required: false,
  unit: null,
};

describe('parseBatchAmazonUrls', () => {
  it('deduplikuje powtórzone linki Amazon z różnymi query stringami i raportuje błędne linie w invalid', () => {
    const raw = [
      '  https://www.amazon.pl/Produkt-Testowy/dp/B08N5WRWNW?ref=sr_1_1&qid=12345  ',
      'https://amazon.pl/gp/product/B08N5WRWNW?th=1&psc=1',
      '',
      '   ',
      'https://allegro.pl/oferta/cos-innego-123456',
      'niepoprawny-tekst',
      'https://www.amazon.de/dp/B08N5WRWNW?ref=xyz',
      'https://www.amazon.pl/dp/B09G9FPHY6/ref=cm_sw_r',
    ].join('\n');

    const res = parseBatchAmazonUrls(raw);
    expect(res.valid).toEqual([
      { url: 'https://www.amazon.pl/dp/B08N5WRWNW', asin: 'B08N5WRWNW', marketplace: 'amazon.pl' },
      { url: 'https://www.amazon.pl/dp/B09G9FPHY6', asin: 'B09G9FPHY6', marketplace: 'amazon.pl' },
    ]);
    expect(res.invalid).toEqual([
      'https://allegro.pl/oferta/cos-innego-123456',
      'niepoprawny-tekst',
      'https://www.amazon.de/dp/B08N5WRWNW?ref=xyz',
    ]);
  });
});

describe('EAN jako Model i Kod producenta', () => {
  const model: AllegroParameter = { id: 'm', name: 'Model', type: 'string', required: true, unit: null };
  const code: AllegroParameter = { id: 'k', name: 'Kod producenta', type: 'string', required: true, unit: null };
  const optModel: AllegroParameter = { id: 'o', name: 'Model', type: 'string', required: false, unit: null };

  it('wypełnia puste wymagane pola i podmienia poprzedni EAN, ręcznych wartości nie rusza', () => {
    const first = applyEanToParameters([], [eanByIdDef, model, code], '5901234123457');
    expect(first.ok && first.parameters.filter((p) => p.id !== '225693')).toEqual([
      { id: 'm', values: ['5901234123457'], origin: 'user' },
      { id: 'k', values: ['5901234123457'], origin: 'user' },
    ]);
    const typed = first.ok ? first.parameters.map((p) => (p.id === 'k' ? { ...p, values: ['ABC-1'] } : p)) : [];
    const second = applyEanToParameters(typed, [eanByIdDef, model, code], '96385074');
    expect(second.ok && second.parameters.find((p) => p.id === 'm')?.values).toEqual(['96385074']);
    expect(second.ok && second.parameters.find((p) => p.id === 'k')?.values).toEqual(['ABC-1']);
  });

  it('słownikowy Model z własną wartością dostaje opcję „inna” i EAN; wybranej wartości słownika nie rusza', () => {
    const dictModel: AllegroParameter = { id: 'dm', name: 'Model', type: 'dictionary', required: false, requiredForProduct: true, unit: null,
      options: { customValuesEnabled: true, ambiguousValueId: 'dm_other' }, dictionary: [{ id: 'dm_1', value: 'AirPods 4' }, { id: 'dm_other', value: 'inny' }] };
    const res = applyEanToParameters([], [eanByIdDef, dictModel], '5901234123457');
    expect(res.ok && res.parameters.find((p) => p.id === 'dm')).toEqual({ id: 'dm', valuesIds: ['dm_other'], values: ['5901234123457'], origin: 'user' });
    const picked = applyEanToParameters([{ id: 'dm', valuesIds: ['dm_1'], origin: 'ai' }], [eanByIdDef, dictModel], '5901234123457');
    expect(picked.ok && picked.parameters.find((p) => p.id === 'dm')?.valuesIds).toEqual(['dm_1']);
  });

  it('pomija pola opcjonalne', () => {
    const res = applyEanToParameters([], [eanByIdDef, optModel], '5901234123457');
    expect(res.ok && res.parameters.some((p) => p.id === 'o')).toBe(false);
  });
});

describe('applyParamInputs', () => {
  const age: AllegroParameter = { id: 'w', name: 'Wysokość', type: 'integer', required: true, unit: 'cm', restrictions: { min: 1, max: 100 } };

  it('wpisuje poprawne wartości i zachowuje pozostałe parametry', () => {
    const res = applyParamInputs([{ id: 'x', values: ['a'], origin: 'ai' }], [colorDef, age, eanByIdDef], [{ id: '1', value: '1_1' }, { id: 'w', value: '12' }]);
    expect(res).toEqual({ errors: {}, parameters: [
      { id: 'x', values: ['a'], origin: 'ai' },
      { id: '1', valuesIds: ['1_1'], origin: 'user' },
      { id: 'w', values: ['12'], origin: 'user' },
    ] });
  });

  it('odrzuca wartość spoza słownika i zakresu, obcy parametr i EAN', () => {
    const res = applyParamInputs([], [colorDef, age, eanByIdDef], [{ id: '1', value: 'zly' }, { id: 'w', value: '500' }, { id: 'obcy', value: 'a' }, { id: '225693', value: '123' }]);
    expect(res.parameters).toEqual([]);
    expect(Object.keys(res.errors).sort()).toEqual(['1', '225693', 'obcy', 'w']);
  });
});

describe('applyEanToParameters', () => {
  const existing: ParamValue[] = [
    { id: '1', valuesIds: ['1_1'], origin: 'template' },
    { id: '225693', values: ['96385074'], origin: 'ai' },
  ];

  it('aktualizuje i zastępuje parametr EAN (id 225693) zachowując pozostałe parametry', () => {
    const res = applyEanToParameters(existing, [colorDef, eanByIdDef], '590 1234-123457');
    expect(res).toEqual({
      ok: true,
      ean: '5901234123457',
      parameters: [
        { id: '1', valuesIds: ['1_1'], origin: 'template' },
        { id: '225693', values: ['5901234123457'], origin: 'user' },
      ],
    });
  });

  it('rozpoznaje parametr EAN po nazwie EAN (GTIN) dla innego ID', () => {
    const res = applyEanToParameters(
      [{ id: '1', valuesIds: ['1_1'], origin: 'template' }],
      [colorDef, eanByNameDef],
      '590 1234-123457',
    );
    expect(res).toEqual({
      ok: true,
      ean: '5901234123457',
      parameters: [
        { id: '1', valuesIds: ['1_1'], origin: 'template' },
        { id: '999001', values: ['5901234123457'], origin: 'user' },
      ],
    });
  });

  it('usunięcie EAN (pusty ciąg) usuwa parametr EAN z listy i zachowuje resztę', () => {
    const res = applyEanToParameters(existing, [colorDef, eanByIdDef], '   ');
    expect(res).toEqual({
      ok: true,
      ean: '',
      parameters: [{ id: '1', valuesIds: ['1_1'], origin: 'template' }],
    });
  });

  it('odrzuca EAN z błędną cyfrą kontrolną lub niepoprawną długością', () => {
    const badCheck = applyEanToParameters(existing, [colorDef, eanByIdDef], '5901234123458');
    expect(badCheck.ok).toBe(false);
    if (!badCheck.ok) expect(badCheck.error).toBeTruthy();

    const badLen = applyEanToParameters(existing, [colorDef, eanByIdDef], '12345');
    expect(badLen.ok).toBe(false);
  });
});
