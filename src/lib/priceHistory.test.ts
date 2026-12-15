import { expect, it } from 'vitest';
import { priceChanges } from './priceHistory';

const op = (kind: string, scope: unknown, id = '1') => ({ id, kind, status: 'confirmed', allegro_offer_id: '111', created_at: '2026-12-15T10:00:00Z', scope });

it('bierze cenę właściwej oferty z pary i pomija edycje bez zmiany ceny', () => {
  const pair = { new_price: 129.99, offers: [{ allegro_offer_id: '222', old_price: 90 }, { allegro_offer_id: '111', old_price: 100 }] };
  expect(priceChanges([
    op('change_price', pair),
    op('edit_offer', { before: { price: 50 }, after: { price: 60 } }, '2'),
    op('edit_offer', { before: { price: 50 }, after: { price: 50 } }, '3'),
    op('edit_offer', null, '4'),
  ])).toMatchObject([{ id: '1', from: 100, to: 129.99 }, { id: '2', from: 50, to: 60 }]);
});
