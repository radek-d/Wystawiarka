import { describe, expect, it } from 'vitest';
import { filterAlerts, type Alert } from './alerts';

const a = (id: string, type: Alert['type'], title: string, at: string): Alert => ({ id, type, title, at, message: '', offerId: null, draftId: null });
const list = [a('1', 'handling_changed', 'Bęben', '2026-12-10T10:00:00Z'), a('2', 'publish_error', 'Akumulator', '2026-12-09T10:00:00Z'), a('3', 'delivery_missing', 'Czepek', '2026-12-11T10:00:00Z')];

describe('filterAlerts', () => {
  it('domyślnie od najnowszych, inne sortowania i filtr typu', () => {
    expect(filterAlerts([...list], {}).map((x) => x.id)).toEqual(['3', '1', '2']);
    expect(filterAlerts([...list], { sort: 'oldest' }).map((x) => x.id)).toEqual(['2', '1', '3']);
    expect(filterAlerts([...list], { sort: 'severity' }).map((x) => x.id)).toEqual(['2', '3', '1']);
    expect(filterAlerts([...list], { sort: 'name' }).map((x) => x.id)).toEqual(['2', '1', '3']);
    expect(filterAlerts([...list], { type: 'publish_error' }).map((x) => x.id)).toEqual(['2']);
  });
});
