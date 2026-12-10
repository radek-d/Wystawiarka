import 'server-only';
// Sign in with ChatGPT: połączenie konta pracownika (OAuth + PKCE), tokeny w Vault, generowanie treści oferty
// przez Responses API z limitu planu ChatGPT użytkownika. Wynik przechodzi tę samą walidację co odpowiedź Claude.
import { randomBytes } from 'node:crypto';
import type { z } from 'zod';
import { aiInputHash, cachedAiOutput, GeneratedOffer, offerPrompt, toGenerateResult, type AiKind, type GenerateResult } from '@/lib/aiOfferGenerator';
import {
  extractJson, hasPlanScope, jsonSchemaOf, jwtPayload, listModels, MANAGE_USAGE_URL, OPENAI_AUTH, parseResponsesStream, pkcePair,
  planHttpError, planStreamError, responsesBody, SCOPES,
} from '@/lib/chatgptPlan';
import type { ProductFacts } from '@/lib/offerContent';
import { ConfigError, HttpError, supabaseAdmin, supabaseServer } from '@/lib/supabase';

/** Konfiguracja aplikacji zarejestrowanej w OpenAI Platform → OAuth apps (po zatwierdzeniu przez OpenAI). */
export function chatgptConfig() {
  const clientId = process.env.OPENAI_OAUTH_CLIENT_ID;
  const redirect = process.env.OPENAI_OAUTH_REDIRECT_URI;
  if (!clientId || !redirect) return null;
  return { clientId, redirect, secret: process.env.OPENAI_OAUTH_CLIENT_SECRET || undefined };
}
function config() {
  const c = chatgptConfig();
  if (!c) throw new ConfigError('Generowanie z ChatGPT nie jest skonfigurowane: aplikacja czeka na zatwierdzenie przez OpenAI (brak OPENAI_OAUTH_CLIENT_ID).');
  return c;
}

export async function authorizeUrl(userId: string) {
  const c = config();
  const admin = supabaseAdmin();
  const state = randomBytes(24).toString('base64url');
  const { verifier, challenge } = pkcePair();
  await admin.from('chatgpt_oauth_states').delete().lt('created_at', new Date(Date.now() - 15 * 60_000).toISOString());
  const { error } = await admin.from('chatgpt_oauth_states').insert({ state, user_id: userId, code_verifier: verifier });
  if (error) throw new Error(`chatgpt_oauth_states: ${error.message}`);
  return `${OPENAI_AUTH.authorize}?${new URLSearchParams({
    response_type: 'code', client_id: c.clientId, redirect_uri: c.redirect, scope: SCOPES, state,
    code_challenge: challenge, code_challenge_method: 'S256', resource: OPENAI_AUTH.api,
  })}`;
}

// refresh_token bywa pominięty przy odświeżeniu (brak rotacji) — wtedy zostaje poprzedni.
type TokenResponse = { access_token: string; refresh_token?: string; expires_in: number; scope?: string; id_token?: string };

async function tokenRequest(body: Record<string, string>): Promise<TokenResponse> {
  const c = config();
  const res = await fetch(OPENAI_AUTH.token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ client_id: c.clientId, ...(c.secret ? { client_secret: c.secret } : {}), ...body }),
  }).catch(() => null);
  if (!res) throw new HttpError(503, 'Brak połączenia z OpenAI', 'CHATGPT_NETWORK');
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) {
    const code = String(json.error ?? res.status);
    throw new HttpError(code === 'invalid_grant' ? 401 : 502, code === 'invalid_grant'
      ? 'Połączenie z ChatGPT wygasło. Połącz konto ponownie w Ustawieniach.'
      : `OpenAI odrzuciło wymianę tokenu (${code})`, code === 'invalid_grant' ? 'CHATGPT_EXPIRED' : 'CHATGPT_OAUTH');
  }
  return json as TokenResponse;
}

async function store(userId: string, t: TokenResponse & { refresh_token: string }, email?: string) {
  const { error } = await supabaseAdmin().rpc('store_chatgpt_tokens', {
    p_user: userId, access_token: t.access_token, refresh_token: t.refresh_token,
    expires_at: new Date(Date.now() + (t.expires_in ?? 3600) * 1000).toISOString(),
    p_scopes: t.scope ?? null, p_email: email ?? null,
  });
  if (error) throw new Error(`store_chatgpt_tokens: ${error.message}`);
}

/** Powrót z OpenAI: weryfikuje state i użytkownika, wymienia kod (PKCE) i zapisuje tokeny w Vault. */
export async function completeAuthorization(state: string, code: string, userId: string) {
  const c = config();
  const admin = supabaseAdmin();
  const { data: st } = await admin.from('chatgpt_oauth_states').select('*').eq('state', state).maybeSingle();
  if (st) await admin.from('chatgpt_oauth_states').delete().eq('state', state);
  if (!st || st.user_id !== userId || Date.now() - new Date(st.created_at).getTime() > 15 * 60_000) {
    throw new HttpError(400, 'Sesja łączenia z ChatGPT wygasła lub należy do innego użytkownika. Spróbuj ponownie.');
  }
  const t = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: c.redirect, code_verifier: st.code_verifier, resource: OPENAI_AUTH.api });
  if (!t.refresh_token) throw new HttpError(502, 'OpenAI nie zwróciło tokenu odświeżania. Połącz konto ponownie.', 'CHATGPT_OAUTH');
  await store(userId, { ...t, refresh_token: t.refresh_token }, jwtPayload(t.id_token).email as string | undefined);
  return { planUsage: hasPlanScope(t.scope) };
}

// shortcut: serializacja odświeżania tylko w obrębie jednej instancji funkcji; przy rotującym refresh tokenie
// konflikt między instancjami rozwiązuje ponowny odczyt z Vault po invalid_grant. Przy większym ruchu: blokada w bazie.
const refreshing = new Map<string, Promise<string>>();

async function readTokens(userId: string) {
  const { data, error } = await supabaseAdmin().rpc('get_chatgpt_tokens', { p_user: userId }).maybeSingle();
  if (error) throw new Error(`get_chatgpt_tokens: ${error.message}`);
  return data as { access_token: string; refresh_token: string; access_expires_at: string; plan_usage: boolean } | null;
}

async function markError(userId: string, status: 'expired' | 'error', message: string) {
  await supabaseAdmin().from('chatgpt_connections').update({ status, last_error: message, updated_at: new Date().toISOString() }).eq('user_id', userId);
}

async function accessToken(userId: string, forceRefresh = false): Promise<string> {
  const t = await readTokens(userId);
  if (!t) throw new HttpError(409, 'Najpierw połącz konto ChatGPT w Ustawienia → Generowanie ofert.', 'CHATGPT_NOT_CONNECTED');
  if (!t.plan_usage) throw new HttpError(403, 'Nie wyrażono zgody na korzystanie z planu ChatGPT. Połącz konto ponownie i zaakceptuj użycie planu.', 'CHATGPT_NO_PLAN_SCOPE');
  if (!forceRefresh && new Date(t.access_expires_at).getTime() - Date.now() > 60_000) return t.access_token;
  const pending = refreshing.get(userId);
  if (pending) return pending;
  const p = (async () => {
    try {
      const n = await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh_token, resource: OPENAI_AUTH.api });
      await store(userId, { ...n, refresh_token: n.refresh_token ?? t.refresh_token });
      return n.access_token;
    } catch (e) {
      // Inna instancja mogła już odświeżyć tokeny — użyj nowszych z Vault; „wygasło” oznaczamy tylko, gdy nic się nie zmieniło.
      const again = await readTokens(userId);
      if (again && (again.refresh_token !== t.refresh_token || again.access_token !== t.access_token)) return again.access_token;
      if (e instanceof HttpError && e.code === 'CHATGPT_EXPIRED') await markError(userId, 'expired', e.message);
      throw e;
    } finally {
      refreshing.delete(userId);
    }
  })();
  refreshing.set(userId, p);
  return p;
}

/** Odłączenie: unieważnia refresh token w OpenAI (jeśli się da) i usuwa tokeny z Vault. */
export async function disconnect(userId: string) {
  const t = await readTokens(userId).catch(() => null);
  let revoked = !t;
  const c = chatgptConfig();
  if (t && c) {
    try {
      const disc = await fetch(OPENAI_AUTH.discovery, { signal: AbortSignal.timeout(10_000) }).then((r) => r.json());
      if (disc.revocation_endpoint) {
        const r = await fetch(disc.revocation_endpoint, {
          method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(10_000),
          body: new URLSearchParams({ token: t.refresh_token, token_type_hint: 'refresh_token', client_id: c.clientId, ...(c.secret ? { client_secret: c.secret } : {}) }),
        });
        revoked = r.ok;
      }
    } catch {
      revoked = false;
    }
  }
  const { error } = await supabaseAdmin().rpc('delete_chatgpt_connection', { p_user: userId });
  if (error) throw new Error(`delete_chatgpt_connection: ${error.message}`);
  return { revoked };
}

let modelCache: string | null = null;
/** Model z OPENAI_MODEL albo pierwszy model dostępny dla planu (GET /v1/models, visibility = list). */
async function chatgptModel(token: string) {
  if (process.env.OPENAI_MODEL) return process.env.OPENAI_MODEL;
  if (modelCache) return modelCache;
  const res = await fetch(`${OPENAI_AUTH.api}/models`, { headers: { Authorization: `Bearer ${token}` } });
  const json = await res.json().catch(() => ({}));
  const m = listModels(json)[0];
  if (!m) throw new HttpError(502, 'Nie udało się pobrać listy modeli dostępnych w planie ChatGPT. Ustaw OPENAI_MODEL.', 'CHATGPT_MODEL');
  return (modelCache = m);
}

const offerJsonSchema = jsonSchemaOf(GeneratedOffer);

/** Generuje treść oferty z planu ChatGPT użytkownika; identyczne wejście zwraca zapisany wynik z ai_jobs. */
export async function generateOfferWithChatGPT(facts: ProductFacts, userId: string, opts: { draftId?: string | null; force?: boolean } = {}): Promise<GenerateResult> {
  const { system, user } = await offerPrompt(facts);
  let token = await accessToken(userId);
  const model = `chatgpt/${await chatgptModel(token)}`;
  const sb = await supabaseServer();
  const inputHash = aiInputHash('generate_offer', model, system, user);
  if (!opts.force) {
    const hit = await cachedAiOutput('generate_offer', inputHash, GeneratedOffer, userId);
    if (hit) return toGenerateResult(hit, true);
  }
  const log = (row: Record<string, unknown>) =>
    sb.from('ai_jobs').insert({ kind: 'generate_offer', model, input_hash: inputHash, draft_id: opts.draftId ?? null, ...row });

  const body = responsesBody(model.slice('chatgpt/'.length), system, user, offerJsonSchema);
  let res: Response | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    res = await fetch(`${OPENAI_AUTH.api}/responses`, {
      method: 'POST', body,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    }).catch(() => null);
    if (res?.status === 401 && attempt === 0) { token = await accessToken(userId, true); continue; }
    break;
  }
  if (!res) throw new HttpError(503, 'Brak połączenia z OpenAI', 'CHATGPT_NETWORK');
  if (!res.ok) {
    const err = planHttpError(res.status, await res.text().catch(() => ''));
    await log({ error: err.code.slice(0, 300) });
    throw new HttpError(err.status, err.message, err.code);
  }
  const r = parseResponsesStream(await res.text());
  const usage = { input_tokens: r.usage?.input_tokens ?? null, output_tokens: r.usage?.output_tokens ?? null };
  if (r.error) {
    const err = planStreamError(r.error);
    await log({ ...usage, error: `stream:${r.error.code ?? 'error'}` });
    throw new HttpError(err.status, err.message, err.code);
  }
  const parsed = GeneratedOffer.safeParse(extractJson(r.text));
  if (!parsed.success) {
    await log({ ...usage, error: 'schema' });
    throw new HttpError(502, 'Odpowiedź ChatGPT nie pasuje do schematu oferty. Spróbuj ponownie.', 'CHATGPT_SCHEMA');
  }
  await log({ ...usage, output: parsed.data });
  return toGenerateResult(parsed.data, false);
}

// ---------- Pomocnik lokalny (tools/chatgpt-helper) ----------
// Tokeny ChatGPT zostają na komputerze pracownika; serwer przygotowuje zapytanie i waliduje wynik.

const LOCAL_MODEL = 'chatgpt-local';
export type LocalOutput = { text: string; model?: string; usage?: { input_tokens?: number; output_tokens?: number } | null };

/** Walidacja wyniku z pomocnika (ten sam schemat co Claude) i zapis w ai_jobs — także nieudanego, do diagnostyki. */
export async function acceptLocalOutput<T extends z.ZodType>(o: {
  kind: AiKind; schema: T; system: string; user: string; out: LocalOutput; draftId?: string | null; label: string;
}): Promise<z.infer<T>> {
  const sb = await supabaseServer();
  const parsed = o.schema.safeParse(extractJson(o.out.text));
  await sb.from('ai_jobs').insert({
    kind: o.kind, model: `${LOCAL_MODEL}/${o.out.model ?? 'unknown'}`.slice(0, 100), input_hash: aiInputHash(o.kind, LOCAL_MODEL, o.system, o.user),
    draft_id: o.draftId ?? null, input_tokens: o.out.usage?.input_tokens ?? null, output_tokens: o.out.usage?.output_tokens ?? null,
    ...(parsed.success ? { output: parsed.data } : { error: 'schema' }),
  });
  if (!parsed.success) throw new HttpError(502, `Odpowiedź ChatGPT nie pasuje do schematu ${o.label}. Spróbuj ponownie.`, 'CHATGPT_SCHEMA');
  return parsed.data;
}

/** Zapytanie dla pomocnika albo zapisany wcześniej wynik użytkownika dla identycznych danych. */
export async function prepareLocal(facts: ProductFacts, userId: string, force = false) {
  const { system, user } = await offerPrompt(facts);
  if (!force) {
    const hit = await cachedAiOutput('generate_offer', aiInputHash('generate_offer', LOCAL_MODEL, system, user), GeneratedOffer, userId);
    if (hit) return { status: 'cached' as const, result: toGenerateResult(hit, true) };
  }
  return { status: 'prepared' as const, instructions: system, input: user, schema: offerJsonSchema };
}

/** Wynik z pomocnika dla treści oferty. */
export async function acceptLocal(facts: ProductFacts, out: LocalOutput, draftId?: string | null): Promise<GenerateResult> {
  const { system, user } = await offerPrompt(facts);
  const output = await acceptLocalOutput({ kind: 'generate_offer', schema: GeneratedOffer, system, user, out, draftId, label: 'oferty' });
  return toGenerateResult(output, false);
}

export { MANAGE_USAGE_URL };
