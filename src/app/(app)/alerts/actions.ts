'use server';
// Stan odczytu alertów (osobny dla każdej osoby, RLS alert_reads) i zatwierdzenie czasu wysyłki.
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { approveHandlingTime } from '@/lib/deliverySync';
import { ConfigError, HttpError, requireSession, supabaseServer } from '@/lib/supabase';

const Handling = z.object({ offerRowId: z.uuid(), from: z.string().max(20), to: z.string().regex(/^PT\d+H$/), manual: z.boolean().optional() });

/** Zatwierdzona zmiana czasu wysyłki jednej oferty w Allegro. Zwraca komunikat błędu albo null. */
export async function approveHandling(input: z.input<typeof Handling>): Promise<string | null> {
  try {
    const s = await requireSession();
    const { offerRowId, from, to, manual } = Handling.parse(input);
    const err = await approveHandlingTime(s, offerRowId, from, to, manual);
    for (const p of ['/alerts', '/offers']) revalidatePath(p);
    return err;
  } catch (e) {
    return e instanceof HttpError || e instanceof ConfigError ? e.message : 'Nieoczekiwany błąd. Sprawdź czas wysyłki w Allegro.';
  }
}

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
