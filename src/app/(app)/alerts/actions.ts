'use server';
// Stan odczytu alertów: osobny dla każdej osoby (RLS alert_reads). Nie zmienia ofert ani decyzji cenowych.
import { z } from 'zod';
import { requireSession, supabaseServer } from '@/lib/supabase';

const Input = z.object({
  accountId: z.uuid(),
  read: z.boolean(),
  items: z.array(z.object({ id: z.string().min(1).max(100), version: z.string().max(300) })).min(1).max(3000),
});

/** Zwraca komunikat błędu albo null. */
export async function markAlerts(input: z.input<typeof Input>): Promise<string | null> {
  const parsed = Input.safeParse(input);
  if (!parsed.success) return 'Nieprawidłowa lista alertów.';
  const { accountId, read, items } = parsed.data;
  try {
    const session = await requireSession({ accountId });
    const sb = await supabaseServer();
    for (let i = 0; i < items.length; i += 200) {
      const part = items.slice(i, i + 200);
      const { error } = read
        ? await sb.from('alert_reads').upsert(part.map((x) => ({ user_id: session.userId, allegro_account_id: accountId, alert_id: x.id, version: x.version, read_at: new Date().toISOString() })))
        : await sb.from('alert_reads').delete().eq('allegro_account_id', accountId).in('alert_id', part.map((x) => x.id));
      if (error) return 'Nie udało się zapisać stanu odczytu alertów.';
    }
    return null;
  } catch {
    return 'Nie udało się zapisać stanu odczytu alertów.';
  }
}
