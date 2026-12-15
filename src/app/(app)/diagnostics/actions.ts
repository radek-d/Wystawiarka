'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { HttpError, requireSession, supabaseAdmin } from '@/lib/supabase';

/** Ręczne zamknięcie jednej lub wielu spraw. Ten sam błąd po zamknięciu otworzy nową. */
export async function resolveEvents(ids: number[]): Promise<string | null> {
  try {
    const s = await requireSession({ fullAccess: true });
    const { data, error } = await supabaseAdmin().from('diagnostic_events').update({ resolved_at: new Date().toISOString(), resolved_by: s.userId })
      .in('id', z.array(z.number().int().positive()).min(1).max(500).parse(ids)).is('resolved_at', null).select('id');
    if (error || !data?.length) return 'Nie ma już czego zamykać. Odśwież stronę.';
    revalidatePath('/diagnostics');
    return null;
  } catch (e) {
    return e instanceof HttpError ? e.message : 'Nieoczekiwany błąd';
  }
}
