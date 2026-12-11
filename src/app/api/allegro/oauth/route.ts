// Połączenie konta Allegro: ?account=<id> rozpoczyna autoryzację w aplikacji tego konta,
// powrót z Allegro (?code&state) kończy ją po weryfikacji state, użytkownika i konta.
import { NextResponse, type NextRequest } from 'next/server';
import { authorizeUrl, completeAuthorization } from '@/lib/allegroClient';
import { ConfigError, HttpError, requireSession } from '@/lib/supabase';

const back = (req: NextRequest, params: Record<string, string>) =>
  NextResponse.redirect(new URL(`/settings/defaults?${new URLSearchParams(params)}`, req.nextUrl.origin));

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  try {
    const account = q.get('account');
    if (account) {
      const s = await requireSession({ accountId: account, fullAccess: true });
      return NextResponse.redirect(await authorizeUrl(account, s.userId));
    }
    if (q.get('error')) return back(req, { oauth: 'error', message: 'Autoryzacja w Allegro została przerwana lub odrzucona' });
    const code = q.get('code');
    const state = q.get('state');
    if (!code || !state) throw new HttpError(400, 'Brak kodu autoryzacji');
    const s = await requireSession({ fullAccess: true });
    const acc = await completeAuthorization(state, code, s.userId, s.accountIds);
    return back(req, { oauth: 'ok', account: acc.id });
  } catch (e) {
    const message = e instanceof HttpError ? e.message : e instanceof ConfigError ? e.message : 'Nie udało się połączyć konta';
    if (!(e instanceof HttpError)) console.error('oauth', e instanceof Error ? e.message : e);
    return back(req, { oauth: 'error', message });
  }
}
