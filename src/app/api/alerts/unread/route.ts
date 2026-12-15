// Liczba nieprzeczytanych alertów konta dla zalogowanej osoby (licznik w menu).
import { z } from 'zod';
import { loadAlerts } from '@/lib/alertsServer';
import { errorResponse, HttpError, requireSession } from '@/lib/supabase';

export async function GET(req: Request) {
  try {
    const account = z.uuid().safeParse(new URL(req.url).searchParams.get('account'));
    if (!account.success) throw new HttpError(400, 'Nieprawidłowe konto');
    await requireSession({ accountId: account.data });
    return Response.json({ unread: (await loadAlerts(account.data)).filter((a) => !a.read).length });
  } catch (e) {
    return errorResponse(e);
  }
}
