import { afterEach, describe, expect, it, vi } from 'vitest';
import { isAllowedOpenAiEndpoint } from './chatgptPlan';
import { TtlCache } from './ttlCache';

describe('isAllowedOpenAiEndpoint', () => {
  it('akceptuje HTTPS na domenie openai.com', () => {
    expect(isAllowedOpenAiEndpoint('https://auth.openai.com/oauth/revoke')).toBe(true);
    expect(isAllowedOpenAiEndpoint('https://api.openai.com/v1/oauth/revoke')).toBe(true);
  });

  it('odrzuca HTTP, inne domeny, ścieżki względne i wartości niebędące tekstem', () => {
    expect(isAllowedOpenAiEndpoint('http://auth.openai.com/oauth/revoke')).toBe(false);
    expect(isAllowedOpenAiEndpoint('https://evil.com/revoke')).toBe(false);
    expect(isAllowedOpenAiEndpoint('https://auth.openai.com.evil.com/revoke')).toBe(false);
    expect(isAllowedOpenAiEndpoint('https://user:pass@auth.openai.com/oauth/revoke')).toBe(false);
    expect(isAllowedOpenAiEndpoint('/oauth/revoke')).toBe(false);
    expect(isAllowedOpenAiEndpoint('')).toBe(false);
    expect(isAllowedOpenAiEndpoint(null)).toBe(false);
    expect(isAllowedOpenAiEndpoint(undefined)).toBe(false);
    expect(isAllowedOpenAiEndpoint(123)).toBe(false);
    expect(isAllowedOpenAiEndpoint({})).toBe(false);
  });
});

describe('TtlCache', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('zwraca zapisaną wartość przed wygaśnięciem i usuwa po TTL', () => {
    vi.useFakeTimers();
    const cache = new TtlCache<string, string>();
    cache.set('user-a', 'gpt-5', 1000);

    expect(cache.get('user-a')).toBe('gpt-5');
    vi.advanceTimersByTime(999);
    expect(cache.get('user-a')).toBe('gpt-5');

    vi.advanceTimersByTime(1);
    expect(cache.get('user-a')).toBeUndefined();
  });

  it('delete() i clear() unieważniają wpisy natychmiast', () => {
    const cache = new TtlCache<string, string>();
    cache.set('user-a', 'gpt-5', 60_000);
    cache.set('user-b', 'gpt-5-mini', 60_000);

    cache.delete('user-a');
    expect(cache.get('user-a')).toBeUndefined();
    expect(cache.get('user-b')).toBe('gpt-5-mini');

    cache.clear();
    expect(cache.get('user-b')).toBeUndefined();
  });

  it('nie miesza wpisów różnych kluczy (izolacja per-user) i nie zapisuje dla ttlMs <= 0', () => {
    const cache = new TtlCache<string, string>();
    cache.set('user-a', 'model-a', 60_000);
    cache.set('user-b', 'model-b', 60_000);
    expect(cache.get('user-a')).toBe('model-a');
    expect(cache.get('user-b')).toBe('model-b');

    cache.set('user-a', 'expired', 0);
    expect(cache.get('user-a')).toBeUndefined();
  });

  it('utrzymuje maksymalny rozmiar 500 wpisów', () => {
    const cache = new TtlCache<number, number>();
    for (let i = 0; i < 510; i++) {
      cache.set(i, i * 2, 60_000);
    }
    expect(cache.get(0)).toBeUndefined();
    expect(cache.get(9)).toBeUndefined();
    expect(cache.get(10)).toBe(20);
    expect(cache.get(509)).toBe(1018);
  });
});
