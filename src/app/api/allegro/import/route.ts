// Ręczny import asortymentu konta (przycisk w rejestrze ofert); automatycznie co 15 minut: /api/cron/refresh-assortment.
import { z } from 'zod';
import { importAssortment } from '@/lib/allegroImport';
import { errorResponse, readJson, requireSession } from '@/lib/supabase';

export const maxDuration = 300;

const Body = z.object({ account: z.uuid() });

export async function POST(req: Request) {
  try {
    const { account } = await readJson(req, Body);
    await requireSession({ accountId: account, fullAccess: true });
    return Response.json(await importAssortment(account));
  } catch (e) {
    return errorResponse(e);
  }
}
