// Pomocnik ChatGPT Wystawiarki — działa lokalnie na komputerze pracownika (127.0.0.1), jak Mikiseller.
// Logowanie kontem ChatGPT (samoobsługowa rejestracja dynamic_agent_client + PKCE), tokeny tylko na tym komputerze,
// generowanie przez Responses API z limitu planu. Wystawiarka (localhost lub Vercel) woła go z przeglądarki.
// Uruchomienie: npm run chatgpt-helper   (Node 24+; zmienne: CHATGPT_HELPER_PORT, WYSTAWIARKA_ORIGINS, CHATGPT_MODEL)
import { createPublicKey, randomBytes, randomUUID, verify, createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  hasPlanScope, jwtPayload, listModels, MANAGE_USAGE_URL, OPENAI_AUTH, parseResponsesStream, pkcePair, planHttpError, planStreamError, responsesBody, SCOPES,
} from '../../src/lib/chatgptPlan.ts';

const PORT = Number(process.env.CHATGPT_HELPER_PORT ?? 47615);
const HOST = `127.0.0.1:${PORT}`;
const REDIRECT = `http://${HOST}/auth/callback`;
const ORIGINS = (process.env.WYSTAWIARKA_ORIGINS ?? 'http://localhost:3000').split(',').map((s) => s.trim()).filter(Boolean);
const STORE = path.join(os.homedir(), '.wystawiarka', 'chatgpt-helper.json');
const ISSUER = 'https://auth.openai.com';

type Tokens = { access: string; refresh: string; expiresAt: number; scope: string };
type Saved = { hostId: string; account?: { clientId: string; subject: string; email?: string }; tokens?: Tokens };

function load(): Saved {
  try {
    return JSON.parse(readFileSync(STORE, 'utf8'));
  } catch {
    return { hostId: `urn:uuid:${randomUUID()}` };
  }
}
/** Zapis atomowy, uprawnienia tylko dla właściciela (na Windows chroni katalog profilu użytkownika). */
function save(s: Saved) {
  mkdirSync(path.dirname(STORE), { recursive: true, mode: 0o700 });
  const tmp = `${STORE}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(s), { mode: 0o600 });
  renameSync(tmp, STORE);
}
let saved = load();
save(saved);

// ---------- OAuth ----------
let pending: { state: string; nonce: string; verifier: string; expires: number } | null = null;

function loginUrl() {
  const { verifier, challenge } = pkcePair();
  pending = { state: randomBytes(24).toString('base64url'), nonce: randomBytes(24).toString('base64url'), verifier, expires: Date.now() + 10 * 60_000 };
  return `${OPENAI_AUTH.authorize}?${new URLSearchParams({
    client_id: saved.account?.clientId ?? 'dynamic_agent_client',
    ...(saved.account ? {} : { agent_name_hint: 'Wystawiarka' }),
    ext_agent_host_id: saved.hostId,
    response_type: 'code', redirect_uri: REDIRECT, scope: SCOPES, resource: OPENAI_AUTH.api,
    state: pending.state, nonce: pending.nonce, code_challenge_method: 'S256', code_challenge: challenge,
  })}`;
}

async function tokenRequest(params: Record<string, string>) {
  const res = await fetch(OPENAI_AUTH.token, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ ...params, resource: OPENAI_AUTH.api }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) throw Object.assign(new Error(`token: ${json.error ?? res.status}`), { code: json.error });
  return json as { access_token: string; refresh_token?: string; expires_in?: number; scope?: string; id_token?: string };
}

/** Weryfikacja id_token: podpis RS256 z JWKS OpenAI, wystawca, odbiorca, nonce i ważność. */
async function verifyIdToken(idToken: string, clientId: string, nonce: string) {
  const [h, p, sig] = idToken.split('.');
  const header = jwtPayload(`x.${h}.x`) as { kid?: string; alg?: string };
  const jwks = await fetch(`${ISSUER}/.well-known/jwks.json`, { signal: AbortSignal.timeout(10_000) }).then((r) => r.json()) as { keys: (Record<string, unknown> & { kid?: string })[] };
  const jwk = jwks.keys.find((k) => k.kid === header.kid);
  if (!jwk || header.alg !== 'RS256') throw new Error('id_token: nieznany klucz');
  const ok = verify('sha256', Buffer.from(`${h}.${p}`), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(sig, 'base64url'));
  const c = jwtPayload(idToken) as { iss?: string; aud?: string | string[]; nonce?: string; exp?: number; sub?: string; email?: string; email_verified?: boolean };
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (!ok || c.iss !== ISSUER || !aud.includes(clientId) || c.nonce !== nonce || !c.exp || c.exp * 1000 < Date.now() || !c.sub) {
    throw new Error('id_token: weryfikacja nieudana');
  }
  return c;
}

const toTokens = (t: Awaited<ReturnType<typeof tokenRequest>>, prev?: Tokens): Tokens => ({
  access: t.access_token, refresh: t.refresh_token ?? prev?.refresh ?? '',
  expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000, scope: t.scope ?? prev?.scope ?? '',
});

async function finishLogin(q: URLSearchParams) {
  const p = pending;
  if (!p || p.expires < Date.now() || q.get('state') !== p.state) throw new Error('Sesja logowania wygasła. Zacznij od nowa w Wystawiarce.');
  pending = null;
  if (q.get('error')) throw new Error('Logowanie zostało przerwane lub odrzucone.');
  const issued = q.get('client_id');
  const clientId = saved.account?.clientId ?? issued ?? '';
  const code = q.get('code');
  if (!/^oaiapp_[A-Za-z0-9_-]+$/.test(clientId) || !code || (issued && issued !== clientId)) throw new Error('Odpowiedź logowania ChatGPT jest niepełna.');
  const t = await tokenRequest({ grant_type: 'authorization_code', client_id: clientId, code, redirect_uri: REDIRECT, code_verifier: p.verifier });
  const claims = await verifyIdToken(t.id_token ?? '', clientId, p.nonce);
  const subject = createHash('sha256').update(claims.sub!).digest('base64url');
  if (saved.account && saved.account.subject !== subject) {
    // Inne konto ChatGPT na tym komputerze: zacznij nową rejestrację.
    saved = { hostId: saved.hostId };
  }
  saved = { ...saved, account: { clientId, subject, email: claims.email_verified ? claims.email : undefined }, tokens: toTokens(t) };
  save(saved);
  return hasPlanScope(t.scope);
}

let refreshing: Promise<string> | null = null;
async function accessToken(force = false): Promise<string> {
  const t = saved.tokens;
  if (!t || !saved.account) throw httpError(409, 'NOT_CONNECTED', 'Pomocnik nie jest połączony z ChatGPT.');
  if (!hasPlanScope(t.scope)) throw httpError(403, 'NO_PLAN_SCOPE', 'Brak zgody na użycie planu ChatGPT. Połącz ponownie i zaakceptuj użycie planu.');
  if (!force && t.expiresAt - Date.now() > 30_000) return t.access;
  refreshing ??= (async () => {
    try {
      const n = await tokenRequest({ grant_type: 'refresh_token', client_id: saved.account!.clientId, refresh_token: t.refresh });
      saved = { ...saved, tokens: toTokens(n, t) };
      save(saved);
      return saved.tokens!.access;
    } catch (e) {
      if ((e as { code?: string }).code === 'invalid_grant') {
        saved = { ...saved, tokens: undefined };
        save(saved);
        throw httpError(401, 'EXPIRED', 'Połączenie z ChatGPT wygasło. Połącz ponownie.');
      }
      throw e;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

async function logout() {
  const t = saved.tokens;
  if (t && saved.account) {
    try {
      // Limit czasu: bez niego zawieszone OpenAI blokuje odłączenie (tokeny i tak usuwamy lokalnie).
      const disc = await fetch(OPENAI_AUTH.discovery, { signal: AbortSignal.timeout(10_000) }).then((r) => r.json());
      if (disc.revocation_endpoint) {
        await fetch(disc.revocation_endpoint, {
          method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(10_000),
          body: new URLSearchParams({ token: t.refresh, token_type_hint: 'refresh_token', client_id: saved.account.clientId }),
        });
      }
    } catch { /* unieważnienie najlepszym wysiłkiem; tokeny i tak usuwamy lokalnie */ }
  }
  saved = { hostId: saved.hostId, account: saved.account };
  save(saved);
}

// ---------- Generowanie ----------
let models: string[] | null = null;
async function pickModel(token: string) {
  if (process.env.CHATGPT_MODEL) return process.env.CHATGPT_MODEL;
  if (!models?.length) {
    const j = await fetch(`${OPENAI_AUTH.api}/models`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json()).catch(() => ({}));
    models = listModels(j);
  }
  return models.includes('gpt-6.2-sol') ? 'gpt-6.2-sol' : models[0] ?? (() => { throw httpError(502, 'NO_MODEL', 'Brak modeli dostępnych w planie ChatGPT.'); })();
}

async function generate(body: { instructions: string; input: string; schema: Record<string, unknown> }) {
  let token = await accessToken();
  const model = await pickModel(token);
  // Treść żądania, tabela błędów planu i parser strumienia wspólne z serwerem (src/lib/chatgptPlan.ts).
  const payload = responsesBody(model, body.instructions, body.input, body.schema);
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${OPENAI_AUTH.api}/responses`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(180_000), body: payload,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    });
    if (res.status === 401 && attempt === 0) { token = await accessToken(true); continue; }
    if (!res.ok) {
      const e = planHttpError(res.status, await res.text().catch(() => ''));
      throw httpError(e.status, e.code, e.message);
    }
    const r = parseResponsesStream(await res.text());
    if (r.error) {
      const e = planStreamError(r.error);
      throw httpError(e.status, e.code, e.message);
    }
    return { text: r.text, usage: r.usage ?? null, model };
  }
}

// ---------- Serwer HTTP (tylko 127.0.0.1) ----------
const httpError = (status: number, code: string, message: string) => Object.assign(new Error(message), { status, code });

function cors(req: http.IncomingMessage, res: http.ServerResponse) {
  const origin = req.headers.origin;
  if (!origin || !ORIGINS.includes(origin)) return false;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  return true;
}
const json = (res: http.ServerResponse, status: number, data: unknown) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
};
const page = (res: http.ServerResponse, status: number, text: string) => {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(`<!doctype html><meta charset="utf-8"><title>Wystawiarka — ChatGPT</title><body style="font:16px system-ui;max-width:32rem;margin:4rem auto">${text}</body>`);
};
async function readBody(req: http.IncomingMessage) {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += c.length;
    if (size > 1_000_000) throw httpError(413, 'TOO_LARGE', 'Za duże zapytanie');
    chunks.push(c);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

const server = http.createServer(async (req, res) => {
  // Ochrona przed DNS rebinding: tylko dokładny host pomocnika.
  if (req.headers.host !== HOST) { res.writeHead(403); return res.end(); }
  const url = new URL(req.url ?? '/', `http://${HOST}`);
  try {
    if (req.method === 'OPTIONS') {
      if (cors(req, res)) {
        res.writeHead(204, {
          'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type',
          'Access-Control-Allow-Private-Network': 'true', 'Access-Control-Max-Age': '600',
        });
      } else if (url.pathname === '/status' && req.headers.origin) {
        // Obca strona może tylko odczytać komunikat ORIGIN_NOT_ALLOWED z /status (bez danych konta).
        res.writeHead(204, {
          'Access-Control-Allow-Origin': req.headers.origin, Vary: 'Origin',
          'Access-Control-Allow-Methods': 'GET', 'Access-Control-Allow-Private-Network': 'true',
        });
      } else res.writeHead(403);
      return res.end();
    }
    if (req.method === 'GET' && url.pathname === '/auth/callback') {
      try {
        const plan = await finishLogin(url.searchParams);
        return page(res, 200, plan
          ? '<h1>Połączono z ChatGPT</h1><p>Możesz zamknąć tę kartę i wrócić do Wystawiarki.</p>'
          : `<h1>Połączono bez zgody na użycie planu</h1><p>Wróć do Wystawiarki i połącz ponownie, akceptując użycie planu ChatGPT.</p>`);
      } catch (e) {
        return page(res, 400, `<h1>Nie udało się połączyć</h1><p>${String((e as Error).message).replace(/[<>&]/g, '')}</p>`);
      }
    }
    const allowed = cors(req, res);
    if (req.method === 'GET' && url.pathname === '/status') {
      if (!allowed) {
        // Strona Wystawiarki spoza WYSTAWIARKA_ORIGINS widzi przyczynę zamiast „pomocnik nie działa”.
        const origin = req.headers.origin;
        if (!origin) return json(res, 403, { error: 'Niedozwolone źródło' });
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        return json(res, 403, { code: 'ORIGIN_NOT_ALLOWED', error: `Dodaj ${origin} do WYSTAWIARKA_ORIGINS i uruchom pomocnika ponownie` });
      }
      const t = saved.tokens;
      return json(res, 200, {
        connected: !!t, planUsage: hasPlanScope(t?.scope), email: saved.account?.email ?? null, manageUsageUrl: MANAGE_USAGE_URL,
      });
    }
    if (req.method === 'POST' && url.pathname === '/login') {
      // Tylko z dozwolonej strony (Origin): zwykły link GET pozwalał dowolnej stronie podmienić rozpoczęte logowanie.
      if (!allowed) return json(res, 403, { error: 'Niedozwolone źródło' });
      return json(res, 200, { url: loginUrl() });
    }
    if (req.method === 'POST' && url.pathname === '/logout') {
      if (!allowed) return json(res, 403, { error: 'Niedozwolone źródło' });
      await logout();
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url.pathname === '/generate') {
      if (!allowed) return json(res, 403, { error: 'Niedozwolone źródło' });
      const b = await readBody(req);
      if (typeof b.instructions !== 'string' || typeof b.input !== 'string' || typeof b.schema !== 'object' || !b.schema) {
        return json(res, 400, { error: 'Nieprawidłowe zapytanie', code: 'BAD_REQUEST' });
      }
      return json(res, 200, await generate(b));
    }
    return json(res, 404, { error: 'Nie znaleziono' });
  } catch (e) {
    const err = e as { status?: number; code?: string; message?: string };
    if (!err.status) console.error('[pomocnik]', err.message);
    return json(res, err.status ?? 500, { error: err.status ? err.message : 'Błąd pomocnika', code: err.code });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Pomocnik ChatGPT Wystawiarki działa: http://${HOST}`);
  console.log(`Dozwolone strony Wystawiarki: ${ORIGINS.join(', ')}`);
  console.log(saved.tokens ? `Połączone konto: ${saved.account?.email ?? 'ChatGPT'}` : 'Nie połączono — kliknij „Połącz” w Wystawiarce (Ustawienia → Generowanie ofert).');
});
