import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { extractJson, hasPlanScope, jsonSchemaOf, listModels, jwtPayload, parseResponsesStream, pkcePair, planHttpError, planStreamError, responsesBody } from './chatgptPlan';

describe('chatgptPlan', () => {
  it('PKCE S256: wyzwanie to base64url(sha256(weryfikator)) bez dopełnienia', () => {
    const { verifier, challenge } = pkcePair();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'));
    expect(challenge).not.toContain('=');
  });

  it('rozpoznaje zgodę na użycie planu tylko po dokładnym zakresie', () => {
    expect(hasPlanScope('openid offline_access chatgpt.tokens.use.direct')).toBe(true);
    expect(hasPlanScope('openid profile email')).toBe(false);
    expect(hasPlanScope('chatgpt.tokens.use.directx')).toBe(false);
    expect(hasPlanScope(undefined)).toBe(false);
  });

  it('odczytuje e-mail z id_token, a przy błędnym tokenie zwraca pusty obiekt', () => {
    const p = Buffer.from(JSON.stringify({ email: 'a@b.pl' })).toString('base64url');
    expect(jwtPayload(`x.${p}.y`).email).toBe('a@b.pl');
    expect(jwtPayload('zly')).toEqual({});
    expect(jwtPayload(undefined)).toEqual({});
  });

  it('składa tekst i zużycie ze strumienia SSE Responses API', () => {
    const sse = [
      'event: response.output_text.delta', 'data: {"type":"response.output_text.delta","delta":"{\\"a\\":"}', '',
      'data: {"type":"response.output_text.delta","delta":"1}"}', '',
      'data: {"type":"response.completed","response":{"output":[{"type":"reasoning"},{"type":"message","content":[{"type":"output_text","text":"{\\"a\\":1}"}]}],"usage":{"input_tokens":10,"output_tokens":5}}}',
    ].join('\n');
    const r = parseResponsesStream(sse);
    expect(r.text).toBe('{"a":1}');
    expect(r.usage).toEqual({ input_tokens: 10, output_tokens: 5 });
    expect(r.error).toBeUndefined();
  });

  it('bez response.completed używa delt, a błąd strumienia zwraca z kodem', () => {
    expect(parseResponsesStream('data: {"type":"response.output_text.delta","delta":"ab"}\ndata: [DONE]').text).toBe('ab');
    const r = parseResponsesStream('data: {"type":"response.failed","response":{"error":{"code":"subscription_sharing_usage_limit_exceeded","message":"x"}}}');
    expect(r.error?.code).toBe('subscription_sharing_usage_limit_exceeded');
  });

  it('czyta modele z trybu planu (models[].slug wg priorytetu) i ze zwykłego API (data[].id)', () => {
    expect(listModels({ models: [{ slug: 'b', priority: 2, visibility: 'list' }, { slug: 'x', visibility: 'hide', priority: 0 }, { slug: 'a', priority: 1, visibility: 'list' }] })).toEqual(['a', 'b']);
    expect(listModels({ data: [{ id: 'gpt-x' }] })).toEqual(['gpt-x']);
    expect(listModels({})).toEqual([]);
  });

  it('wyciąga JSON z czystego tekstu, bloku ```json i tekstu z otoczką', () => {
    expect(extractJson('{"x":1}')).toEqual({ x: 1 });
    expect(extractJson('```json\n{"x":2}\n```')).toEqual({ x: 2 });
    expect(extractJson('Oto wynik: {"x":3} koniec')).toEqual({ x: 3 });
    expect(extractJson('brak')).toBeUndefined();
  });

  it('mapuje błędy planu z odpowiedzi HTTP i strumienia na status, kod i komunikat', () => {
    expect(planHttpError(429, '{"error":{"code":"subscription_sharing_user_not_eligible"}}')).toMatchObject({ status: 403, code: 'subscription_sharing_user_not_eligible' });
    expect(planHttpError(429, 'nie json')).toMatchObject({ status: 429, code: 'CHATGPT_RATE_LIMIT' });
    expect(planHttpError(500, '{"error":{"type":"server_error"}}')).toMatchObject({ status: 502, code: 'CHATGPT_ERROR', message: 'Błąd OpenAI (500, server_error)' });
    expect(planStreamError({ code: 'subscription_sharing_usage_unavailable' }).status).toBe(503);
    expect(planStreamError({ code: 'x' })).toMatchObject({ status: 502, code: 'CHATGPT_STREAM' });
  });

  it('buduje treść żądania Responses API zgodną z ograniczeniami Preview i schemat bez $schema', () => {
    const schema = jsonSchemaOf(z.object({ a: z.string() }));
    expect(schema.$schema).toBeUndefined();
    expect(schema.type).toBe('object');
    const b = JSON.parse(responsesBody('m', 'zasady', 'dane', schema));
    expect(b).toMatchObject({ model: 'm', store: false, stream: true, instructions: 'zasady', text: { format: { type: 'json_schema', strict: true, schema } } });
    expect(b.input[0].content[0].text).toBe('dane');
    for (const k of ['temperature', 'max_output_tokens', 'metadata', 'previous_response_id']) expect(b).not.toHaveProperty(k);
  });
});
