import { expect, it } from 'vitest';
import { fillEmpty, titlePhrases } from './autoQueueHelpers';

it('fillEmpty uzupełnia tylko puste pola szkicu', () => {
  expect(fillEmpty(
    { title: 'Wpisany ręcznie', description: '', bullets: [], autoQueue: { state: 'running' } },
    { title: 'Z Amazon', description: 'Opis', bullets: ['a'], brand: null, images: ['x'] },
  )).toEqual({ title: 'Wpisany ręcznie', description: 'Opis', bullets: ['a'], autoQueue: { state: 'running' }, images: ['x'] });
});

it('titlePhrases szuka całym tytułem i jego pierwszymi członami, bez powtórzeń', () => {
  expect(titlePhrases('Lampka biurkowa LED, ładowarka - biała | USB-C, 10 W')).toEqual([
    'Lampka biurkowa LED, ładowarka - biała | USB-C, 10 W', 'Lampka biurkowa LED', 'ładowarka', 'biała',
  ]);
  expect(titlePhrases('Lampka biurkowa')).toEqual(['Lampka biurkowa']);
});
