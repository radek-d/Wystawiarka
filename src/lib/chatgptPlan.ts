// Czyste funkcje dla Sign in with ChatGPT (bez sekretów i wywołań sieci) — testowane w chatgptPlan.test.ts.
// Wspólne dla serwera (chatgptClient.ts) i lokalnego pomocnika (tools/chatgpt-helper/helper.ts uruchamianego zwykłym
// `node`), dlatego bez aliasów '@/...' i bez składni TS, której Node nie umie usunąć (enum, namespace itp.).
import { createHash, randomBytes } from 'node:crypto';
import { toJSONSchema, type ZodType } from 'zod';

export const OPENAI_AUTH = {
  authorize: 'https://auth.openai.com/api/accounts/authorize',
  token: 'https://auth.openai.com/api/accounts/oauth/token',
  discovery: 'https://auth.openai.com/.well-known/openid-configuration',
  api: 'https://api.openai.com/v1',
};
export const PLAN_SCOPE = 'chatgpt.tokens.use.direct';
export const SCOPES = `openid profile email offline_access resource.invoke ${PLAN_SCOPE}`;
export const MANAGE_USAGE_URL = 'https://chatgpt.com/settings/usage';

/** Weryfikuje, czy URL endpointu z OIDC discovery należy do HTTPS domeny openai.com. */
export function isAllowedOpenAiEndpoint(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== 'string') return false;
  try {
    const u = new URL(rawUrl);
    return u.protocol === 'https:' && !u.username && !u.password
      && (u.hostname === 'openai.com' || u.hostname.endsWith('.openai.com'));
  } catch {
    return false;
  }
}

const b64url = (b: Buffer) => b.toString('base64url');

/** PKCE S256: weryfikator i wyzwanie (base64url bez dopełnienia). */
export function pkcePair() {
  const verifier = b64url(randomBytes(32));
  return { verifier, challenge: b64url(createHash('sha256').update(verifier).digest()) };
}

export const hasPlanScope = (scope: string | null | undefined) => (scope ?? '').split(/\s+/).includes(PLAN_SCOPE);

/** Payload JWT bez weryfikacji podpisu — tylko do wyświetlenia e-maila z id_token otrzymanego bezpośrednio z endpointu tokenów. */
export function jwtPayload(token: string | undefined): Record<string, unknown> {
  try {
    return JSON.parse(Buffer.from(token!.split('.')[1], 'base64url').toString('utf8'));
  } catch {
    return {};
  }
}

/** Modele z GET /v1/models: w trybie planu lista models[] (slug, visibility, priority); w zwykłym API data[] (id). */
export function listModels(json: unknown): string[] {
  const j = (json ?? {}) as { models?: { slug?: string; visibility?: string; priority?: number }[]; data?: { id?: string; visibility?: string }[] };
  const plan = (j.models ?? []).filter((m) => m.slug && (!m.visibility || m.visibility === 'list'))
    .sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99)).map((m) => m.slug!);
  return plan.length ? plan : (j.data ?? []).filter((m) => m.id && (!m.visibility || m.visibility === 'list')).map((m) => m.id!);
}

/** JSON Schema dla text.format Responses API (bez pola $schema). */
export function jsonSchemaOf(schema: ZodType): Record<string, unknown> {
  const s = toJSONSchema(schema) as Record<string, unknown>;
  delete s.$schema;
  return s;
}

/** Treść POST /v1/responses w trybie planu. Ograniczenia Preview: store=false, stream=true, instrukcje w `instructions`
 *  (bez wiadomości system, temperature, max_output_tokens, metadata, previous_response_id). */
export function responsesBody(model: string, instructions: string, input: string, schema: Record<string, unknown>) {
  return JSON.stringify({
    model, store: false, stream: true, instructions,
    input: [{ role: 'user', content: [{ type: 'input_text', text: input }] }],
    text: { format: { type: 'json_schema', name: 'oferta_allegro', strict: true, schema } },
  });
}

export const PLAN_ERRORS: Record<string, [number, string]> = {
  subscription_sharing_usage_limit_exceeded: [429, 'Wyczerpano limit planu ChatGPT dla tej aplikacji. Sprawdź limit w „Zarządzaj limitem” albo użyj trybu Claude Chat.'],
  subscription_sharing_user_not_eligible: [403, 'Twój plan ChatGPT nie pozwala na użycie w tej aplikacji (lub administrator workspace to wyłączył).'],
  subscription_sharing_usage_unavailable: [503, 'Użycie planu ChatGPT jest chwilowo niedostępne. Spróbuj ponownie za chwilę.'],
};

export type PlanError = { status: number; code: string; message: string };

/** Odpowiedź HTTP z błędem Responses API → status, kod i komunikat dla użytkownika. */
export function planHttpError(httpStatus: number, bodyText: string): PlanError {
  const j = extractJson(bodyText) as { error?: { code?: string; type?: string } } | undefined;
  const code = j?.error?.code ?? j?.error?.type ?? '';
  const known = PLAN_ERRORS[code];
  if (known) return { status: known[0], code, message: known[1] };
  if (httpStatus === 429) return { status: 429, code: 'CHATGPT_RATE_LIMIT', message: PLAN_ERRORS.subscription_sharing_usage_limit_exceeded[1] };
  return { status: 502, code: 'CHATGPT_ERROR', message: `Błąd OpenAI (${httpStatus}${code ? `, ${code}` : ''})` };
}

/** Błąd zgłoszony w strumieniu SSE (response.failed, error) → status, kod i komunikat. */
export function planStreamError(e: { code?: string }): PlanError {
  const known = PLAN_ERRORS[e.code ?? ''];
  return known ? { status: known[0], code: e.code!, message: known[1] }
    : { status: 502, code: 'CHATGPT_STREAM', message: 'ChatGPT przerwał generowanie. Spróbuj ponownie.' };
}

export type StreamResult = { text: string; usage?: { input_tokens: number; output_tokens: number }; error?: { code?: string; message?: string } };

/** Składa odpowiedź Responses API ze strumienia SSE: delty tekstu, finalny response.completed i błędy. */
export function parseResponsesStream(sse: string): StreamResult {
  let deltas = '';
  let final: string | null = null;
  let usage: StreamResult['usage'];
  let error: StreamResult['error'];
  for (const line of sse.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue;
    const raw = line.slice(5).trim();
    if (!raw || raw === '[DONE]') continue;
    let ev: { type?: string; delta?: string; response?: Record<string, unknown>; error?: StreamResult['error']; code?: string; message?: string };
    try { ev = JSON.parse(raw); } catch { continue; }
    if (ev.type === 'response.output_text.delta' && typeof ev.delta === 'string') deltas += ev.delta;
    else if (ev.type === 'response.completed' && ev.response) {
      const out = (ev.response.output ?? []) as { type?: string; content?: { type?: string; text?: string }[] }[];
      final = out.flatMap((o) => (o.type === 'message' ? o.content ?? [] : []))
        .filter((c) => c.type === 'output_text').map((c) => c.text ?? '').join('');
      usage = ev.response.usage as StreamResult['usage'];
    } else if (ev.type === 'response.failed' || ev.type === 'response.incomplete') {
      error = (ev.response?.error as StreamResult['error']) ?? { code: ev.type, message: String((ev.response?.incomplete_details as { reason?: string })?.reason ?? '') };
    } else if (ev.type === 'error') {
      error = ev.error ?? { code: ev.code, message: ev.message };
    }
  }
  return { text: final || deltas, usage, error };
}

/** Wyciąga obiekt JSON z tekstu modelu (także gdy owinięty w ```json). */
export function extractJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(t);
  } catch {
    const a = t.indexOf('{');
    const b = t.lastIndexOf('}');
    if (a < 0 || b <= a) return undefined;
    try { return JSON.parse(t.slice(a, b + 1)); } catch { return undefined; }
  }
}
