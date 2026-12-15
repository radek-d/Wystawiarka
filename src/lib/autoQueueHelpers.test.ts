import { expect, it } from 'vitest';
import { canResume, fillEmpty, titlePhrases } from './autoQueueHelpers';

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

it('canResume wznawia czekające i przerwane, a nie błędy, trwające ani bardzo stare', () => {
  const now = Date.parse('2026-12-15T12:00:00Z');
  const aq = (state: 'queued' | 'running' | 'ready' | 'error', minutesAgo: number) => ({ state, step: '', updatedAt: new Date(now - minutesAgo * 60_000).toISOString() });
  expect(canResume(aq('queued', 1), now)).toBe(true);
  expect(canResume(aq('running', 2), now)).toBe(false);
  expect(canResume(aq('running', 7), now)).toBe(true);
  expect(canResume(aq('error', 7), now)).toBe(false);
  expect(canResume(aq('ready', 7), now)).toBe(false);
  expect(canResume(aq('queued', 8 * 24 * 60), now)).toBe(false);
  expect(canResume({ state: 'queued', step: '' }, now)).toBe(false);
  expect(canResume(null, now)).toBe(false);
});
