import { describe, expect, it } from 'vitest';
import { ACTION_FILTER, filterAlerts, withReads, type Alert } from './alerts';

const a = (id: string, type: Alert['type'], title: string, at: string): Alert => ({ id, type, title, at, message: '', offerId: null, draftId: null, version: '', read: false });
const list = [a('1', 'handling_changed', 'Bęben', '2026-12-10T10:00:00Z'), a('2', 'publish_error', 'Akumulator', '2026-12-09T10:00:00Z'), a('3', 'delivery_missing', 'Czepek', '2026-12-11T10:00:00Z')];

describe('withReads', () => {
  const raw = { id: 'omargin:1', type: 'low_margin' as const, title: 'A', message: '', at: '2026-12-15T07:00:00Z', offerId: null, draftId: null };

  it('ponowny odczyt tej samej sytuacji zostaje przeczytany, a zmiana kosztu znów daje nowy alert', () => {
    const reads = [{ alert_id: 'omargin:1', version: 'zmiana1|50|99.99' }];
    expect(withReads([{ ...raw, at: '2026-12-15T13:00:00Z', version: 'zmiana1|50|99.99' }], reads)[0].read).toBe(true);
    expect(withReads([{ ...raw, version: 'zmiana2|55|99.99' }], reads)[0].read).toBe(false);
    expect(withReads([raw], [])[0]).toMatchObject({ read: false, version: '' });
    expect(withReads([{ ...raw, version: 'x'.repeat(400) }], [{ alert_id: 'omargin:1', version: 'x'.repeat(300) }])[0].read).toBe(true);
  });

  it('filtr stanu odczytu', () => {
    const two = withReads([raw, { ...raw, id: 'b' }], [{ alert_id: 'b', version: '' }]);
    expect(filterAlerts(two, { state: 'unread' }).map((x) => x.id)).toEqual(['omargin:1']);
    expect(filterAlerts(two, { state: 'read' }).map((x) => x.id)).toEqual(['b']);
  });

  it('filtr jednej oferty (okienko otwarte przy zamówieniu)', () => {
    const two = withReads([raw, { ...raw, id: 'b', offerId: '18418350460' }], []);
    expect(filterAlerts(two, { offer: '18418350460' }).map((x) => x.id)).toEqual(['b']);
  });
});

describe('filterAlerts', () => {
  it('„Wymaga akcji” pokazuje sprawy do decyzji, bez historii, informacji i odrzuconych propozycji', () => {
    const margin = (id: string, status: string) => ({ ...a(id, 'low_margin', id, '2026-12-10T10:00:00Z'), price: { offerRowId: id, proposal: { id, status } } });
    const rows = [...list, a('4', 'handling_pending', 'D', '2026-12-08T10:00:00Z'), a('5', 'price_changed', 'E', '2026-12-08T10:00:00Z'), margin('6', 'open'), margin('7', 'rejected'), margin('8', 'uncertain')];
    expect(filterAlerts(rows, { type: ACTION_FILTER, sort: 'name' }).map((x) => x.id)).toEqual(['6', '8', '2', '4']);
  });

  it('domyślnie od najnowszych, inne sortowania i filtr typu', () => {
    expect(filterAlerts([...list], {}).map((x) => x.id)).toEqual(['3', '1', '2']);
    expect(filterAlerts([...list], { sort: 'oldest' }).map((x) => x.id)).toEqual(['2', '1', '3']);
    expect(filterAlerts([...list], { sort: 'severity' }).map((x) => x.id)).toEqual(['2', '3', '1']);
    expect(filterAlerts([...list], { sort: 'name' }).map((x) => x.id)).toEqual(['2', '1', '3']);
    expect(filterAlerts([...list], { type: 'publish_error' }).map((x) => x.id)).toEqual(['2']);
  });
});
