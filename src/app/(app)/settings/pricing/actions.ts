'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { PricingInput, warsawMonth, type PricingValues } from '@/lib/pricingSchema';
import { HttpError, requireSession, supabaseServer } from '@/lib/supabase';

const message = (e: unknown) => (e instanceof z.ZodError ? e.issues[0].message : e instanceof HttpError ? e.message : 'Nieoczekiwany błąd');

/** Zapis progów i zarobku. `updatedAt` to wersja widziana w formularzu — nowszej zmiany innej osoby nie nadpisujemy. */
export async function savePricing(raw: PricingValues, updatedAt: string): Promise<string | null> {
  try {
    const s = await requireSession({ fullAccess: true });
    const v = PricingInput.parse(raw);
    const { data, error } = await (await supabaseServer()).from('pricing_settings')
      .update({ thresholds: v.thresholds, min_profit_net: v.minProfitNet, delivery_fee_gross: v.deliveryFeeGross, updated_by: s.userId, updated_at: new Date().toISOString() })
      .eq('id', 1).eq('updated_at', updatedAt).select('id');
    if (error) return 'Nie udało się zapisać ustawień';
    if (!data.length) return 'Ktoś zmienił te ustawienia w międzyczasie. Odśwież stronę i sprawdź je ponownie.';
    revalidatePath('/', 'layout');
    return null;
  } catch (e) {
    return message(e);
  }
}

export async function saveGoal(accountId: string, newOffers: number): Promise<string | null> {
  try {
    const s = await requireSession({ accountId: z.uuid().parse(accountId), fullAccess: true });
    const { error } = await (await supabaseServer()).from('monthly_goals').upsert({
      allegro_account_id: accountId, month: warsawMonth(), new_offers: z.number('Podaj liczbę ofert').int('Podaj liczbę całkowitą').min(0).max(100_000).parse(newOffers),
      updated_by: s.userId, updated_at: new Date().toISOString(),
    });
    if (error) return 'Nie udało się zapisać celu';
    revalidatePath('/');
    revalidatePath('/settings/pricing');
    return null;
  } catch (e) {
    return message(e);
  }
}
