import { describe, expect, it } from 'vitest';
import { shouldRetry } from './allegroRetry';

describe('shouldRetry — ponowienia wywołań Allegro', () => {
  it('POST: tylko 429, nigdy po błędzie sieci ani 5xx (mógł już zadziałać)', () => {
    expect(shouldRetry('POST', 429, 0)).toBe(true);
    expect(shouldRetry('post', 'network', 0)).toBe(false);
    expect(shouldRetry('POST', 500, 0)).toBe(false);
    expect(shouldRetry('POST', 503, 1)).toBe(false);
  });

  it('POST oznaczony jako idempotentny (podgląd prowizji) ponawiamy jak GET', () => {
    expect(shouldRetry('POST', 'network', 0, true)).toBe(true);
    expect(shouldRetry('POST', 502, 0, true)).toBe(true);
  });

  it('GET, PUT, PATCH, DELETE: błąd sieci do 2 prób, 429 i 5xx do 3', () => {
    for (const m of ['GET', 'PUT', 'PATCH', 'DELETE']) {
      expect(shouldRetry(m, 'network', 1)).toBe(true);
      expect(shouldRetry(m, 'network', 2)).toBe(false);
      expect(shouldRetry(m, 500, 2)).toBe(true);
      expect(shouldRetry(m, 500, 3)).toBe(false);
      expect(shouldRetry(m, 429, 3)).toBe(false);
    }
  });

  it('błędów 4xx (poza 429) nie ponawiamy', () => {
    expect(shouldRetry('GET', 400, 0)).toBe(false);
    expect(shouldRetry('GET', 404, 0)).toBe(false);
  });
});
