// Połącz konto ChatGPT: przekierowanie na oficjalny ekran logowania OpenAI (state + PKCE zapisane po stronie serwera).
import { NextResponse, type NextRequest } from 'next/server';
import { authorizeUrl } from '@/lib/chatgptClient';
import { ConfigError, HttpError, requireSession } from '@/lib/supabase';

export async function GET(req: NextRequest) {
  try {
    const s = await requireSession();
    return NextResponse.redirect(await authorizeUrl(s.userId));
  } catch (e) {
    const message = e instanceof HttpError || e instanceof ConfigError ? e.message : 'Nie udało się rozpocząć łączenia z ChatGPT';
    if (!(e instanceof HttpError) && !(e instanceof ConfigError)) console.error('chatgpt oauth', e instanceof Error ? e.message : e);
    return NextResponse.redirect(new URL(`/settings/ai?${new URLSearchParams({ oauth: 'error', message })}`, req.nextUrl.origin));
  }
}
