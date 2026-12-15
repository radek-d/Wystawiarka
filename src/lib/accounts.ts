import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getSession, type Session } from './supabase';

export type Account = { id: string; code: string; name: string; environment: 'sandbox' | 'production' };
export const ACCOUNT_COOKIE = 'wys_account';

/** Sesja + konta użytkownika + konto wybrane w przełączniku (cookie, z kontrolą dostępu). */
export const getWorkspace = cache(async (): Promise<{ session: Session; accounts: Account[]; current: Account | null }> => {
  const session = await getSession();
  if (!session) redirect('/login');
  const accounts: Account[] = session.accounts;
  const wanted = (await cookies()).get(ACCOUNT_COOKIE)?.value;
  const current = accounts.find((a) => a.id === wanted) ?? accounts[0] ?? null;
  return { session, accounts, current };
});
