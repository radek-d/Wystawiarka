// Powrót z OpenAI po zgodzie: weryfikacja state i użytkownika, wymiana kodu, zapis tokenów w Vault.
import { NextResponse, type NextRequest } from 'next/server';
import { completeAuthorization } from '@/lib/chatgptClient';
import { ConfigError, HttpError, requireSession } from '@/lib/supabase';

const back = (req: NextRequest, params: Record<string, string>) =>
  NextResponse.redirect(new URL(`/settings/ai?${new URLSearchParams(params)}`, req.nextUrl.origin));

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  try {
    if (q.get('error')) return back(req, { oauth: 'error', message: 'Łączenie z ChatGPT zostało przerwane lub odrzucone' });
    const code = q.get('code');
    const state = q.get('state');
    if (!code || !state) throw new HttpError(400, 'Brak kodu autoryzacji');
    const s = await requireSession();
    const r = await completeAuthorization(state, code, s.userId);
    return back(req, { oauth: r.planUsage ? 'ok' : 'no_plan' });
  } catch (e) {
    const message = e instanceof HttpError || e instanceof ConfigError ? e.message : 'Nie udało się połączyć konta ChatGPT';
    if (!(e instanceof HttpError) && !(e instanceof ConfigError)) console.error('chatgpt callback', e instanceof Error ? e.message : e);
    return back(req, { oauth: 'error', message });
  }
}
