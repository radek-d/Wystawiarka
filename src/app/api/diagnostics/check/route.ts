// Sprawdzenie usługi na żądanie (szefostwo i administrator). Wyłącznie odczyty: nic nie zmienia w Allegro ani w danych.
import { z } from 'zod';
import { allegro } from '@/lib/allegroClient';
import { sanitize } from '@/lib/diagnostics';
import { errorResponse, readJson, requireSession, supabaseAdmin, supabaseServer } from '@/lib/supabase';

export const maxDuration = 60;

const Body = z.discriminatedUnion('service', [
  z.object({ service: z.literal('allegro'), account: z.uuid() }),
  z.object({ service: z.literal('supabase') }),
]);

export async function POST(req: Request) {
  try {
    const b = await readJson(req, Body);
    const s = await requireSession({ fullAccess: true, accountId: b.service === 'allegro' ? b.account : undefined });
    const started = Date.now();
    const run = async (name: string, fn: () => Promise<unknown>) => {
      try {
        await fn();
        return { name, ok: true, message: 'Działa' };
      } catch (e) {
        return { name, ok: false, message: sanitize(e instanceof Error ? e.message : 'Nieznany błąd').slice(0, 300) };
      }
    };
    const unwrap = async (p: PromiseLike<{ error: { message: string } | null }>) => { const { error } = await p; if (error) throw new Error(error.message); };
    const checks = b.service === 'allegro'
      ? [await run('Autoryzacja', () => allegro(b.account, '/me')),
        await run('Oferty', () => allegro(b.account, '/sale/offers', { query: { limit: '1' } })),
        await run('Zdarzenia ofert', () => allegro(b.account, '/sale/offer-events', { query: { limit: '1' } }))]
      : await Promise.all([
        run('Sesja i uprawnienia', async () => unwrap((await supabaseServer()).from('team_memberships').select('user_id').eq('user_id', s.userId).limit(1))),
        run('Baza danych', () => unwrap(supabaseAdmin().from('drafts').select('id').limit(1))),
        run('Pliki zdjęć', () => unwrap(supabaseAdmin().storage.listBuckets())),
      ]);
    return Response.json({ checks, ms: Date.now() - started, at: new Date().toISOString() });
  } catch (e) {
    return errorResponse(e);
  }
}
