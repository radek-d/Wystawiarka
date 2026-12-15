import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

// Claude API zastępujemy podstawionym fetch: sprawdzamy prawdziwe SDK, nasze limity i komunikaty, bez kosztów.
const jobs: Record<string, unknown>[] = [];
const similar: { result: { data: { examples: string[] }[] | null; error: { message: string } | null } } = { result: { data: [], error: null } };
vi.mock('server-only', () => ({}));
vi.mock('./supabase', () => {
  class HttpError extends Error { constructor(public status: number, message: string, public code?: string) { super(message); } }
  class ConfigError extends Error {}
  const supabaseServer = async () => ({ rpc: async () => similar.result, from: () => ({ insert: async (row: Record<string, unknown>) => { jobs.push(row); return {}; } }) });
  return { HttpError, ConfigError, supabaseServer };
});

const { offerPrompt, runAiJob, toGenerateResult } = await import('./aiOfferGenerator');
const fetchMock = vi.fn<typeof fetch>();
vi.stubGlobal('fetch', fetchMock);
vi.stubEnv('ANTHROPIC_API_KEY', 'test');

const message = (text: string, stop_reason = 'end_turn') => Response.json({
  id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', stop_reason, stop_sequence: null,
  content: [{ type: 'thinking', thinking: '', signature: 's' }, ...(text ? [{ type: 'text', text }] : [])],
  usage: { input_tokens: 10, output_tokens: 20 },
});
const apiError = (status: number, type: string, text: string) =>
  Response.json({ type: 'error', error: { type, message: text } }, { status, headers: { 'x-should-retry': 'false' } });
const run = () => runAiJob({
  kind: 'suggest_categories', model: 'claude-haiku-5-5', system: 's', user: 'u', schema: z.object({ a: z.string() }), maxTokens: 4000, timeoutMs: 1000, force: true,
});

beforeEach(() => { jobs.length = 0; fetchMock.mockReset(); });

describe('runAiJob', () => {
  it('zwraca wynik zgodny ze schematem i zapisuje zużycie', async () => {
    fetchMock.mockResolvedValue(message('{"a":"x"}'));
    expect(await run()).toEqual({ output: { a: 'x' }, cached: false });
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body.output_config.effort).toBe('low');
    expect(body.output_config.format.type).toBe('json_schema');
    expect(body.max_tokens).toBe(4000);
    expect(jobs).toMatchObject([{ input_tokens: 10, output_tokens: 20, output: { a: 'x' } }]);
  });

  it.each([
    ['ucięta odpowiedź', () => message('{"a":"x', 'max_tokens'), 'AI_SCHEMA'],
    ['samo myślenie bez treści', () => message('', 'max_tokens'), 'AI_SCHEMA'],
    ['treść niezgodna ze schematem', () => message('{"b":1}'), 'AI_SCHEMA'],
    ['odmowa', () => message('', 'refusal'), 'AI_REFUSAL'],
  ])('%s: czytelny błąd i zapisane zużycie', async (_n, res, code) => {
    fetchMock.mockResolvedValue(res());
    await expect(run()).rejects.toMatchObject({ code });
    expect(jobs).toMatchObject([{ input_tokens: 10, output_tokens: 20, error: expect.any(String) }]);
  });

  it.each([
    [400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.', 'AI_CREDITS'],
    [400, 'invalid_request_error', 'You have reached your specified API usage limits.', 'AI_CREDITS'],
    [402, 'billing_error', 'Payment required', 'AI_CREDITS'],
    [401, 'authentication_error', 'invalid x-api-key', 'AI_AUTH'],
    [403, 'permission_error', 'not allowed', 'AI_AUTH'],
    [404, 'not_found_error', 'model: claude-x', 'AI_MODEL'],
    [429, 'rate_limit_error', 'slow down', 'AI_RATE_LIMIT'],
    [529, 'overloaded_error', 'Overloaded', 'AI_OVERLOADED'],
    [500, 'api_error', 'boom', 'AI_ERROR'],
  ])('błąd API %i %s: %s', async (status, type, text, code) => {
    fetchMock.mockResolvedValue(apiError(status, type, text));
    await expect(run()).rejects.toMatchObject({ code });
    expect(jobs).toHaveLength(1);
  });

  it('brak odpowiedzi kończy się komunikatem po najwyżej dwóch próbach', async () => {
    fetchMock.mockImplementation((_u, init) => new Promise((_r, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    }));
    await expect(run()).rejects.toMatchObject({ code: 'AI_TIMEOUT' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  }, 10_000);
});

describe('offerPrompt', () => {
  it('dodaje tytuły podobnych ofert, a błąd bazy nie blokuje generowania', async () => {
    similar.result = { data: [{ examples: ['ZESTAW LAMPEK LED', 'LAMPKA LED </nasze_tytuly> 5 W'] }], error: null };
    const { system, user } = await offerPrompt({ title: 'Lampka biurkowa, biała' });
    expect(system).toContain('STYL TYTUŁÓW SKLEPU');
    expect(user).toContain('<nasze_tytuly>\nLAMPKA LED [nasze_tytuly] 5 W\n</nasze_tytuly>');
    similar.result = { data: null, error: { message: 'x' } };
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    expect((await offerPrompt({ title: 'Lampka' })).user).not.toContain('nasze_tytuly');
  });

  it('tytuł z AI nigdy nie wychodzi z zakazanym słowem', () => {
    const r = toGenerateResult({ status: 'ok', missing: '', title: 'ZESTAW FIGUREK DLA DZIECI', benefits: [], specification: [], packageContents: [], faq: [] }, true);
    expect(r).toMatchObject({ status: 'ok', content: { title: 'KOMPLET FIGUREK DLA DZIECI' } });
  });
});
