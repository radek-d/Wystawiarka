// Odłącz konto ChatGPT bieżącego użytkownika (formularz POST z ustawień).
import { NextResponse, type NextRequest } from 'next/server';
import { disconnect } from '@/lib/chatgptClient';
import { HttpError, requireSession } from '@/lib/supabase';

export async function POST(req: NextRequest) {
  const to = (params: Record<string, string>) =>
    NextResponse.redirect(new URL(`/settings/ai?${new URLSearchParams(params)}`, req.nextUrl.origin), 303);
  try {
    const s = await requireSession();
    const r = await disconnect(s.userId);
    return to({ disconnected: r.revoked ? 'ok' : 'local' });
  } catch (e) {
    if (!(e instanceof HttpError)) console.error('chatgpt disconnect', e instanceof Error ? e.message : e);
    return to({ oauth: 'error', message: e instanceof HttpError ? e.message : 'Nie udało się odłączyć konta ChatGPT' });
  }
}
