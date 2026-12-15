// Wznowienie synchronizacji jednego konta (odczyt z Allegro od ostatniego zdarzenia). Publikacji i cen nie ponawia:
// te operacje wracają do swojego szkicu lub alertu, gdzie obowiązuje zatwierdzony zakres.
import { z } from 'zod';
import { syncAccountEvents } from '@/lib/allegroImport';
import { logDiagnostic, resolveSyncDiagnostics } from '@/lib/diagnosticsServer';
import { errorResponse, readJson, requireSession } from '@/lib/supabase';

export const maxDuration = 300;

const Body = z.object({ account: z.uuid() });

export async function POST(req: Request) {
  try {
    const { account } = await readJson(req, Body);
    await requireSession({ fullAccess: true, accountId: account });
    try {
      const r = await syncAccountEvents(account, Date.now() + (maxDuration - 60) * 1000);
      if (r.done) await resolveSyncDiagnostics(account);
      return Response.json(r);
    } catch (e) {
      await logDiagnostic({ module: 'allegro_sync', code: 'SYNC_EVENTS_FAILED', message: e instanceof Error ? e.message : 'Nieznany błąd', accountId: account });
      throw e;
    }
  } catch (e) {
    return errorResponse(e);
  }
}
