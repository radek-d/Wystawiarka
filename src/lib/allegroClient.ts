import 'server-only';
// Klient Allegro REST API: osobna aplikacja OAuth2 dla każdego konta (ALLEGRO_1_* / ALLEGRO_2_*),
// tokeny w Supabase Vault, odświeżanie po stronie serwera, ponowienia przy limitach i błędach 5xx.
import { createHash, randomBytes } from 'node:crypto';
import { shouldRetry } from '@/lib/allegroRetry';
import { ConfigError, HttpError, supabaseAdmin } from '@/lib/supabase';
import { TtlCache } from '@/lib/ttlCache';

export type AllegroAccountRow = { id: string; code: string; name: string; app_slot: number; environment: 'sandbox' | 'production' };

const MEDIA = 'application/vnd.allegro.public.v1+json';
// Allegro wymaga identyfikacji aplikacji w nagłówku User-Agent (ciąg z generatora Allegro).
const UA = () => ({ 'User-Agent': process.env.ALLEGRO_USER_AGENT || 'WystawiarkaOfert/1.0.0 (+https://github.com/radek-d/Wystawiarka)' });

export function hosts(env: AllegroAccountRow['environment']) {
  const base = env === 'sandbox' ? 'allegro.pl.allegrosandbox.pl' : 'allegro.pl';
  return { auth: `https://${base}/auth/oauth`, api: `https://api.${base}`, upload: `https://upload.${base}`, web: `https://${base}` };
}

function appConfig(slot: number) {
  const id = process.env[`ALLEGRO_${slot}_CLIENT_ID`];
  const secret = process.env[`ALLEGRO_${slot}_CLIENT_SECRET`];
  const redirect = process.env[`ALLEGRO_${slot}_REDIRECT_URI`];
  if (!id || !secret || !redirect) throw new ConfigError(`Brak konfiguracji aplikacji Allegro nr ${slot} (ALLEGRO_${slot}_CLIENT_ID/SECRET/REDIRECT_URI)`);
  return { id, secret, redirect };
}

export class AllegroError extends HttpError {
  constructor(status: number, message: string, code: string, public details?: unknown) {
    super(status, message, code);
  }
}

const accountCache = new TtlCache<string, AllegroAccountRow>();
const tokenCache = new TtlCache<string, string>();
const categoryCache = new TtlCache<string, CategoryInfo>();
const categoryParamsCache = new TtlCache<string, AllegroParameter[]>();

async function loadAccount(accountId: string): Promise<AllegroAccountRow> {
  const cached = accountCache.get(accountId);
  if (cached) return cached;
  const { data, error } = await supabaseAdmin().from('allegro_accounts').select('id, code, name, app_slot, environment').eq('id', accountId).single();
  if (error || !data) throw new HttpError(404, 'Nieznane konto Allegro');
  const acc = data as AllegroAccountRow;
  accountCache.set(accountId, acc, 60_000);
  return acc;
}

// ---------- OAuth2 (authorization code + PKCE) ----------

const b64url = (b: Buffer) => b.toString('base64url');

/** Tworzy adres autoryzacji powiązany z kontem i użytkownikiem (state + PKCE zapisane po stronie serwera). */
export async function authorizeUrl(accountId: string, userId: string) {
  const acc = await loadAccount(accountId);
  const app = appConfig(acc.app_slot);
  const state = b64url(randomBytes(24));
  const verifier = b64url(randomBytes(48));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  const admin = supabaseAdmin();
  await admin.from('oauth_states').delete().lt('created_at', new Date(Date.now() - 15 * 60_000).toISOString());
  const { error } = await admin.from('oauth_states').insert({ state, allegro_account_id: acc.id, user_id: userId, code_verifier: verifier });
  if (error) throw new Error(`oauth_states: ${error.message}`);
  const q = new URLSearchParams({
    response_type: 'code', client_id: app.id, redirect_uri: app.redirect, state,
    code_challenge_method: 'S256', code_challenge: challenge,
  });
  return `${hosts(acc.environment).auth}/authorize?${q}`;
}

async function tokenRequest(acc: AllegroAccountRow, body: Record<string, string>) {
  const app = appConfig(acc.app_slot);
  const res = await fetch(`${hosts(acc.environment).auth}/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${app.id}:${app.secret}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded', ...UA(),
    },
    body: new URLSearchParams(body),
    signal: AbortSignal.timeout(15_000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Bez treści odpowiedzi w logach: może zawierać dane uwierzytelniające.
    throw new AllegroError(res.status === 400 ? 401 : 502, 'Allegro odrzuciło autoryzację', String(json.error ?? 'oauth_error'));
  }
  return json as { access_token: string; refresh_token: string; expires_in: number };
}

/** Powrót z Allegro: weryfikuje state, użytkownika i konto, wymienia kod na tokeny i zapisuje je w Vault. */
export async function completeAuthorization(state: string, code: string, userId: string, allowedAccountIds?: string[]): Promise<AllegroAccountRow> {
  const admin = supabaseAdmin();
  const { data: st } = await admin.from('oauth_states').delete().eq('state', state).eq('user_id', userId).select('*').maybeSingle();
  if (!st || Date.now() - new Date(st.created_at).getTime() > 15 * 60_000) {
    throw new HttpError(400, 'Sesja autoryzacji wygasła lub należy do innego użytkownika. Rozpocznij połączenie ponownie.', 'OAUTH_STATE');
  }
  if (allowedAccountIds && !allowedAccountIds.includes(st.allegro_account_id)) {
    throw new HttpError(403, 'Brak dostępu do tego konta Allegro', 'FORBIDDEN');
  }
  const acc = await loadAccount(st.allegro_account_id);
  const app = appConfig(acc.app_slot);
  const tok = await tokenRequest(acc, { grant_type: 'authorization_code', code, redirect_uri: app.redirect, code_verifier: st.code_verifier });
  const me = await fetch(`${hosts(acc.environment).api}/me`, {
    headers: { Authorization: `Bearer ${tok.access_token}`, Accept: MEDIA, ...UA() },
    signal: AbortSignal.timeout(15_000),
  })
    .then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const { error } = await admin.rpc('store_allegro_tokens', {
    acc: acc.id, access_token: tok.access_token, refresh_token: tok.refresh_token,
    expires_at: new Date(Date.now() + tok.expires_in * 1000).toISOString(),
    p_seller_id: me?.id ?? null, p_seller_login: me?.login ?? null, p_user: userId,
  });
  if (error) throw new Error(`store_allegro_tokens: ${error.message}`);
  tokenCache.delete(acc.id);
  return acc;
}

// shortcut: blokada odświeżania tylko w obrębie jednej instancji; odświeżenie przez inną instancję rozpoznajemy po zmianie
// zapisanych tokenów (po invalid_grant i po 401). Gdy mimo to pojawią się fałszywe wygaśnięcia, dodać blokadę w bazie (advisory lock).
const refreshing = new Map<string, Promise<string>>();

async function markConnection(accountId: string, status: 'expired' | 'error', message: string) {
  tokenCache.delete(accountId);
  await supabaseAdmin().from('allegro_connections').update({ status, last_error: message, updated_at: new Date().toISOString() })
    .eq('allegro_account_id', accountId);
}

type StoredTokens = { access_token: string; refresh_token: string; access_expires_at: string };

async function readTokens(acc: AllegroAccountRow): Promise<StoredTokens | undefined> {
  const { data, error } = await supabaseAdmin().rpc('get_allegro_tokens', { acc: acc.id });
  if (error) throw new Error(`get_allegro_tokens: ${error.message}`);
  return data?.[0];
}

/** `used`: token, który właśnie dostał 401 — jeśli zapisany jest już inny, odświeżyła go inna instancja. */
async function accessToken(acc: AllegroAccountRow, forceRefresh = false, used?: string): Promise<string> {
  if (forceRefresh) {
    tokenCache.delete(acc.id);
  } else {
    const cached = tokenCache.get(acc.id);
    if (cached) return cached;
  }
  const t = await readTokens(acc);
  if (!t?.access_token) throw new AllegroError(409, `Konto ${acc.name} nie jest połączone z Allegro`, 'NOT_CONNECTED');
  const expiresAt = new Date(t.access_expires_at).getTime();
  if (forceRefresh && used && t.access_token !== used) {
    tokenCache.set(acc.id, t.access_token, Math.min(60_000, expiresAt - Date.now() - 120_000));
    return t.access_token;
  }
  if (!forceRefresh && expiresAt - Date.now() > 120_000) {
    tokenCache.set(acc.id, t.access_token, Math.min(60_000, expiresAt - Date.now() - 120_000));
    return t.access_token;
  }

  const pending = refreshing.get(acc.id);
  if (pending) return pending;
  const p = (async () => {
    try {
      const tok = await tokenRequest(acc, { grant_type: 'refresh_token', refresh_token: t.refresh_token, redirect_uri: appConfig(acc.app_slot).redirect });
      const { error } = await supabaseAdmin().rpc('store_allegro_tokens', {
        acc: acc.id, access_token: tok.access_token, refresh_token: tok.refresh_token,
        expires_at: new Date(Date.now() + tok.expires_in * 1000).toISOString(),
      });
      if (error) throw new Error(`store_allegro_tokens: ${error.message}`);
      tokenCache.delete(acc.id);
      return tok.access_token;
    } catch (e) {
      if (e instanceof AllegroError && e.status === 401) {
        // Refresh token jest jednorazowy: inna instancja mogła go właśnie zużyć — chwilę czekamy na jej zapis i bierzemy nowe tokeny.
        await sleep(1000);
        const now = await readTokens(acc).catch(() => undefined);
        if (now?.access_token && (now.refresh_token !== t.refresh_token || now.access_expires_at !== t.access_expires_at)) return now.access_token;
        await markConnection(acc.id, 'expired', 'Autoryzacja wygasła — połącz konto ponownie');
        throw new AllegroError(409, `Autoryzacja konta ${acc.name} wygasła. Połącz konto ponownie w ustawieniach.`, 'AUTH_EXPIRED');
      }
      throw e;
    } finally {
      refreshing.delete(acc.id);
    }
  })();
  refreshing.set(acc.id, p);
  return p;
}

// ---------- Wywołania API ----------

/** `idempotent`: POST bez skutków ubocznych (podgląd, upload pliku), który wolno ponawiać po błędzie sieci i 5xx. */
type CallOpts = { method?: string; body?: unknown; query?: Record<string, string | string[] | undefined>; headers?: Record<string, string>; host?: 'api' | 'upload'; raw?: BodyInit; idempotent?: boolean };
export type AllegroResponse<T> = { status: number; data: T; headers: Headers };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function userMessage(status: number, json: { errors?: { userMessage?: string; message?: string }[] }) {
  const first = json?.errors?.[0];
  return first?.userMessage || first?.message || `Allegro zwróciło błąd ${status}`;
}

/** Wywołanie w imieniu konta Allegro z jego aplikacją i tokenami. Ponawia według shouldRetry (POST tylko 429), raz odświeża token przy 401. */
export async function allegro<T = unknown>(accountId: string, path: string, o: CallOpts = {}): Promise<AllegroResponse<T>> {
  const acc = await loadAccount(accountId);
  const url = new URL(path, hosts(acc.environment)[o.host ?? 'api']);
  for (const [k, v] of Object.entries(o.query ?? {})) {
    if (Array.isArray(v)) v.forEach((x) => url.searchParams.append(k, x));
    else if (v !== undefined) url.searchParams.set(k, v);
  }
  const method = o.method ?? 'GET';
  let token = await accessToken(acc);
  let refreshed = false;
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`, Accept: MEDIA, 'Accept-Language': 'pl-PL', ...UA(),
          ...(o.body !== undefined ? { 'Content-Type': MEDIA } : {}), ...o.headers,
        },
        body: o.raw ?? (o.body !== undefined ? JSON.stringify(o.body) : undefined),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      if (shouldRetry(method, 'network', attempt, o.idempotent)) { await sleep(1000 * 2 ** attempt); continue; }
      throw new AllegroError(504, 'Brak odpowiedzi z Allegro', 'NETWORK');
    }
    if (res.status === 401 && !refreshed) { refreshed = true; token = await accessToken(acc, true, token); continue; }
    if ((res.status === 429 || res.status >= 500) && shouldRetry(method, res.status, attempt, o.idempotent)) {
      const retryAfter = Number(res.headers.get('retry-after')) || 2 ** attempt;
      await sleep(Math.min(retryAfter, 10) * 1000);
      continue;
    }
    const text = await res.text();
    const json = text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : null;
    if (!res.ok) {
      const code = res.status === 403 ? 'FORBIDDEN' : res.status === 404 ? 'NOT_FOUND' : res.status === 429 ? 'RATE_LIMIT' : `HTTP_${res.status}`;
      throw new AllegroError(res.status >= 500 ? 502 : res.status === 401 ? 409 : res.status, userMessage(res.status, json), code, json?.errors);
    }
    return { status: res.status, data: json as T, headers: res.headers };
  }
}

/** Wysyła plik obrazu do Allegro i zwraca adres zdjęcia na serwerach Allegro. */
export async function uploadImage(accountId: string, bytes: Uint8Array, contentType = 'image/jpeg') {
  const r = await allegro<{ location: string }>(accountId, '/sale/images', {
    // Ponowienie najwyżej zostawi nieużyty plik na serwerach Allegro, więc traktujemy upload jak idempotentny.
    method: 'POST', host: 'upload', raw: Buffer.from(bytes), headers: { 'Content-Type': contentType }, idempotent: true,
  });
  return r.data.location;
}

// ---------- Kategorie, parametry, prowizja ----------

export type CategoryInfo = { id: string; name: string; leaf: boolean; path: string };

export async function category(accountId: string, id: string): Promise<CategoryInfo> {
  const cacheKey = `${accountId}:${id}`;
  const cached = categoryCache.get(cacheKey);
  if (cached) return cached;
  const chain: { id: string; name: string; leaf: boolean }[] = [];
  let cur: string | null = id;
  while (cur && chain.length < 10) {
    const { data }: AllegroResponse<{ id: string; name: string; leaf: boolean; parent: { id: string } | null }> =
      await allegro(accountId, `/sale/categories/${encodeURIComponent(cur)}`);
    chain.unshift({ id: data.id, name: data.name, leaf: data.leaf });
    cur = data.parent?.id ?? null;
  }
  const self = chain[chain.length - 1];
  const info = { id: self.id, name: self.name, leaf: self.leaf, path: chain.map((c) => c.name).join(' › ') };
  categoryCache.set(cacheKey, info, 5 * 60_000);
  return info;
}

export async function categoryChildren(accountId: string, parentId?: string) {
  const { data } = await allegro<{ categories: { id: string; name: string; leaf: boolean }[] }>(accountId, '/sale/categories',
    { query: { 'parent.id': parentId } });
  return data.categories;
}

export async function matchingCategories(accountId: string, name: string): Promise<CategoryInfo[]> {
  const { data } = await allegro<{ matchingCategories: { id: string; name: string; parent?: unknown; leaf?: boolean }[] }>(accountId,
    '/sale/matching-categories', { query: { name: name.slice(0, 200) } });
  const flat = (c: { id: string; name: string; parent?: unknown }): string[] =>
    c.parent ? [...flat(c.parent as { id: string; name: string; parent?: unknown }), c.name] : [c.name];
  return (data.matchingCategories ?? []).slice(0, 10).map((c) => ({ id: c.id, name: c.name, leaf: true, path: flat(c).join(' › ') }));
}

export type AllegroParameter = {
  id: string; name: string; type: 'dictionary' | 'string' | 'integer' | 'float' | string;
  required: boolean; requiredForProduct?: boolean; unit: string | null;
  options?: { describesProduct?: boolean; customValuesEnabled?: boolean; ambiguousValueId?: string | null };
  dictionary?: { id: string; value: string; dependsOnValueIds?: string[] }[];
  restrictions?: { min?: number; max?: number; minLength?: number; maxLength?: number; allowedNumberOfValues?: number; range?: boolean; precision?: number; multipleChoices?: boolean };
  requiredIf?: unknown; displayedIf?: unknown;
};

export async function categoryParameters(accountId: string, categoryId: string) {
  const cacheKey = `${accountId}:${categoryId}`;
  const cached = categoryParamsCache.get(cacheKey);
  if (cached) return cached;
  const { data } = await allegro<{ parameters: AllegroParameter[] }>(accountId, `/sale/categories/${encodeURIComponent(categoryId)}/parameters`);
  categoryParamsCache.set(cacheKey, data.parameters, 5 * 60_000);
  return data.parameters;
}

/** Prowizja dla ceny i kategorii z kalkulatora Allegro (D4). Zwraca kwotę brutto w PLN. */
export async function commissionPreview(accountId: string, categoryId: string, priceGross: number) {
  const { data } = await allegro<{ commissions?: { fee: { amount: string; currency: string } }[] }>(accountId, '/pricing/offer-fee-preview', {
    method: 'POST', idempotent: true,
    // Allegro odrzuca podgląd (422) bez pól publication i parameters, nawet pustych.
    body: { offer: { category: { id: categoryId }, sellingMode: { format: 'BUY_NOW', price: { amount: priceGross.toFixed(2), currency: 'PLN' } }, publication: {}, parameters: [] } },
  });
  const list = data.commissions ?? [];
  if (!list.length) throw new AllegroError(422, 'Allegro nie zwróciło prowizji dla tej kategorii', 'NO_COMMISSION');
  return Math.round(list.reduce((s, c) => s + Number(c.fee.amount), 0) * 100) / 100;
}

/** Produkty z katalogu Allegro o danym kodzie EAN/GTIN (tylko odczyt). Służy wyłącznie do sprawdzenia kodu, nigdy do wyboru kategorii. */
export async function productsByGtin(accountId: string, gtin: string) {
  const { data } = await allegro<{ products?: { id: string; name: string; category?: { id: string; path?: { name: string }[] } }[] }>(
    accountId, '/sale/products', { query: { mode: 'GTIN', phrase: gtin, language: 'pl-PL' } });
  return (data.products ?? []).map((p) => ({
    id: p.id, name: p.name, categoryId: p.category?.id ?? '', category: p.category?.path?.slice(1).map((x) => x.name).join(' > ') || p.category?.id || '',
  }));
}
