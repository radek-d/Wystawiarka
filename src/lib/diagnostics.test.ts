import { expect, it } from 'vitest';
import { groupEvents, nextSyncAt, sanitize, syncIsLate, type EventRow } from './diagnostics';

const ev = (o: Partial<EventRow>): EventRow => ({
  id: 1, module: 'allegro_publish', code: 'ERROR', message: 'Błąd', allegro_account_id: null, ref: null,
  first_seen_at: '2026-12-10T10:00:00Z', last_seen_at: '2026-12-10T10:00:00Z', occurrences: 1, resolved_at: null, ...o,
});

it('łączy powtórzenia, a osobno trzyma inne konto i sprawy rozwiązane', () => {
  const groups = groupEvents([
    ev({ id: 1, ref: { draft_id: 'a' } }),
    ev({ id: 2, occurrences: 3, ref: { draft_ids: ['a', 'b'] }, first_seen_at: '2026-12-09T10:00:00Z', last_seen_at: '2026-12-11T10:00:00Z' }),
    ev({ id: 3, allegro_account_id: 'x' }),
    ev({ id: 4, resolved_at: '2026-12-12T10:00:00Z' }),
  ]);
  expect(groups).toHaveLength(3);
  expect(groups[0]).toMatchObject({ ids: [1, 2], occurrences: 4, draftIds: ['a', 'b'], first_seen_at: '2026-12-09T10:00:00Z', last_seen_at: '2026-12-11T10:00:00Z' });
});

it('liczy następne uruchomienie i opóźnienie synchronizacji', () => {
  const now = Date.parse('2026-12-15T10:07:00Z');
  expect(nextSyncAt(now)).toBe('2026-12-15T10:15:00.000Z');
  expect(syncIsLate('2026-12-15T09:30:00Z', now)).toBe(false);
  expect(syncIsLate('2026-12-15T09:20:00Z', now)).toBe(true);
  expect(syncIsLate(null, now)).toBe(true);
});

it('usuwa z raportu sekrety i dane osób, zostawia identyfikatory', () => {
  const id = '00000000-0000-0000-0000-0000000000a1';
  const out = sanitize(`szkic ${id} jan.k@example.com tel 600 700 800 Bearer abc.def refresh_token=sekret123 eyJhbGciOiJI.eyJzdWIiOiIx.c2lnbmF0dXJl ${'A1'.repeat(20)}`);
  expect(out).toBe(`szkic ${id} [e-mail] tel [telefon] Bearer [token] refresh_token=[ukryte] [token] [token]`);
});
