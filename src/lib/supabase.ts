import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { z } from 'zod';

const url = () => process.env.NEXT_PUBLIC_SUPABASE_URL!;
const publishableKey = () => process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;

/** Klient w imieniu zalogowanego użytkownika (RLS obowiązuje). */
export async function supabaseServer() {
  const store = await cookies();
  return createServerClient(url(), publishableKey(), {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          list.forEach(({ name, value, options }) => store.set(name, value, options));
        } catch {
          // Wywołanie z Server Component: sesję odświeża proxy.ts.
        }
      },
    },
  });
}

let adminClient: { key: string; client: SupabaseClient } | null = null;

/** Klient serwisowy (omija RLS). Tylko w kodzie serwera, po własnym sprawdzeniu uprawnień. */
export function supabaseAdmin() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new ConfigError('Brak SUPABASE_SERVICE_ROLE_KEY w konfiguracji serwera');
  const cacheKey = `${url()}:${key}`;
  if (adminClient?.key === cacheKey) return adminClient.client;
  const client = createClient(url(), key, { auth: { persistSession: false, autoRefreshToken: false } });
  adminClient = { key: cacheKey, client };
  return client;
}

export class ConfigError extends Error {}
export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

export type Session = {
  userId: string;
  email: string | undefined;
  role: 'manager' | 'admin' | 'employee' | null;
  fullAccess: boolean;
  accountIds: string[];
  /** Konta Allegro użytkownika (kolejność przełącznika). */
  accounts: { id: string; code: string; name: string; environment: 'sandbox' | 'production' }[];
};

/** Bieżący użytkownik z rolą i listą kont Allegro, do których ma dostęp. */
export const getSession = cache(async (): Promise<Session | null> => {
  const sb = await supabaseServer();
  const { data } = await sb.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) return null;
  // Rola i konta w jednym zapytaniu (funkcja my_workspace, z regułami RLS).
  const { data: ws } = await sb.rpc('my_workspace');
  const w = (ws ?? {}) as { role?: Session['role']; accounts?: Session['accounts'] };
  const role = w.role ?? null;
  const accounts = role ? w.accounts ?? [] : [];
  return {
    userId,
    email: data.claims.email as string | undefined,
    role,
    fullAccess: role === 'manager' || role === 'admin',
    accountIds: accounts.map((a) => a.id),
    accounts,
  };
});

/** Wymaga zalogowania i członkostwa; opcjonalnie dostępu do konta i pełnych uprawnień. */
export async function requireSession(opts: { accountId?: string; fullAccess?: boolean } = {}) {
  const s = await getSession();
  if (!s) throw new HttpError(401, 'Zaloguj się ponownie');
  if (!s.role) throw new HttpError(403, 'Konto nie należy do zespołu');
  if (opts.accountId && !s.accountIds.includes(opts.accountId)) throw new HttpError(403, 'Brak dostępu do tego konta Allegro');
  if (opts.fullAccess && !s.fullAccess) throw new HttpError(403, 'Ta operacja wymaga roli szefostwa lub administratora');
  return s;
}

/** Odczyt i walidacja ciała żądania JSON. */
export async function readJson<T extends z.ZodType>(req: Request, schema: T): Promise<z.infer<T>> {
  const parsed = schema.safeParse(await req.json().catch(() => undefined));
  if (!parsed.success) {
    // Tylko ścieżki i kody błędów, bez wartości (mogą zawierać dane produktu).
    console.warn('readJson 400', new URL(req.url).pathname, parsed.error.issues.map((i) => `${i.path.join('.')}:${i.code}`).join(', '));
    throw new HttpError(400, 'Nieprawidłowe dane żądania', 'BAD_REQUEST');
  }
  return parsed.data;
}

/** Wspólna obsługa błędów w Route Handlers: czytelny komunikat, bez szczegółów technicznych dla klienta. */
export function errorResponse(e: unknown) {
  if (e instanceof HttpError) return Response.json({ error: e.message, code: e.code }, { status: e.status });
  if (e instanceof ConfigError) return Response.json({ error: e.message, code: 'CONFIG' }, { status: 503 });
  console.error(e instanceof Error ? e.message : e);
  return Response.json({ error: 'Nieoczekiwany błąd serwera' }, { status: 500 });
}
