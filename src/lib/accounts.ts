import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getSession, supabaseServer, type Session } from './supabase';

export type Account = { id: string; code: string; name: string; environment: 'sandbox' | 'production' };
export const ACCOUNT_COOKIE = 'wys_account';

/** Sesja + konta użytkownika + konto wybrane w przełączniku (cookie, z kontrolą dostępu). */
export const getWorkspace = cache(async (): Promise<{ session: Session; accounts: Account[]; current: Account | null }> => {
  const session = await getSession();
  if (!session) redirect('/login');
  const sb = await supabaseServer();
  const { data } = await sb.from('allegro_accounts').select('id, code, name, environment').order('app_slot');
  const accounts = ((data ?? []) as Account[]).filter((a) => session.accountIds.includes(a.id));
  const wanted = (await cookies()).get(ACCOUNT_COOKIE)?.value;
  const current = accounts.find((a) => a.id === wanted) ?? accounts[0] ?? null;
  return { session, accounts, current };
});
