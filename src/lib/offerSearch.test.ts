import { expect, it } from 'vitest';
import { offerSearch } from './offerSearch';

it('przecinek i nawiasy w tytule nie psują wyszukiwania ani filtra', () => {
  expect(offerSearch(' SERWETKI 50,8 CM  (6 SZT) ')).toBe('title.ilike.%SERWETKI 50_8 CM _6 SZT_%,allegro_offer_id.eq.5086');
  expect(offerSearch('19024321397')).toBe('title.ilike.%19024321397%,allegro_offer_id.eq.19024321397');
  expect(offerSearch('tunel')).toBe('title.ilike.%tunel%,allegro_offer_id.eq.0');
});
it('pusta fraza albo same znaki specjalne to brak wyszukiwania', () => {
  for (const q of [undefined, '  ', '%', ', _']) expect(offerSearch(q)).toBeNull();
});
