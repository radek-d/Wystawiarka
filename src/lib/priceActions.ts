'use server';
// Akcje okna zmiany ceny (alerty i karta produktu). Uprawnienia i dane sprawdza priceChange po stronie serwera.
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { approvePrice, priceDialog, quoteOffers, type ApproveInput, type ApproveResult, type PriceDialogData, type PriceQuote } from '@/lib/priceChange';
import { ConfigError, HttpError, requireSession, supabaseAdmin } from '@/lib/supabase';

const message = (e: unknown) => (e instanceof HttpError || e instanceof ConfigError ? e.message : 'Nieoczekiwany błąd');
const Price = z.number().positive().max(1_000_000).refine((p) => Math.abs(p * 100 - Math.round(p * 100)) < 1e-6);

export async function loadPriceDialog(offerId: string): Promise<{ ok: true; data: PriceDialogData } | { ok: false; error: string }> {
  try {
    const s = await requireSession();
    return { ok: true, data: await priceDialog(s, z.uuid().parse(offerId)) };
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}

export async function quotePrice(ids: string[], price: number): Promise<{ ok: true; quotes: Record<string, PriceQuote> } | { ok: false; error: string }> {
  try {
    const s = await requireSession();
    return { ok: true, quotes: await quoteOffers(s, z.array(z.uuid()).min(1).max(6).parse(ids), Price.parse(price)) };
  } catch (e) {
    return { ok: false, error: e instanceof z.ZodError ? 'Podaj cenę większą od zera, najwyżej dwa miejsca po przecinku.' : message(e) };
  }
}

const Approve = z.object({
  price: Price, legacyConsent: z.boolean(), acceptBelow: z.boolean(),
  items: z.array(z.object({ id: z.uuid(), currentPrice: z.number(), purchaseGross: z.number() })).min(1).max(2),
});

export async function approvePriceChange(raw: ApproveInput): Promise<ApproveResult> {
  try {
    const s = await requireSession();
    const r = await approvePrice(s, Approve.parse(raw));
    for (const p of ['/alerts', '/offers', '/']) revalidatePath(p);
    return r;
  } catch (e) {
    return { ok: false, error: e instanceof z.ZodError ? 'Podaj cenę większą od zera, najwyżej dwa miejsca po przecinku.' : message(e) };
  }
}

/** Odrzucenie propozycji: cena w Allegro zostaje, a ta sama propozycja nie wróci, dopóki nie zmieni się koszt lub cena. */
export async function rejectProposal(proposalId: string): Promise<string | null> {
  try {
    const s = await requireSession();
    const { data } = await supabaseAdmin().from('price_proposals')
      .update({ status: 'rejected', decided_by: s.userId, decided_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('id', z.uuid().parse(proposalId)).in('allegro_account_id', s.accountIds).eq('status', 'open').select('id');
    if (!data?.length) return 'Ta propozycja nie czeka już na decyzję. Odśwież stronę.';
    revalidatePath('/alerts');
    return null;
  } catch (e) {
    return message(e);
  }
}
