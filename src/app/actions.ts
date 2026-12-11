'use server';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { ACCOUNT_COOKIE } from '@/lib/accounts';
import { getSession, supabaseServer } from '@/lib/supabase';

export async function switchAccount(accountId: string) {
  const s = await getSession();
  if (!s || !s.accountIds.includes(accountId)) throw new Error('Brak dostępu do tego konta');
  (await cookies()).set(ACCOUNT_COOKIE, accountId, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
  });
}

export async function signOut() {
  const sb = await supabaseServer();
  await sb.auth.signOut();
  redirect('/login');
}
