'use server';
// Akcje okna zmiany ceny (alerty i karta produktu). Uprawnienia i dane sprawdza priceChange po stronie serwera.
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { approveResume, resumeDialog, type ResumeData, type ResumeInput } from '@/lib/offerResume';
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

export async function loadResumeDialog(offerId: string): Promise<{ ok: true; data: ResumeData } | { ok: false; error: string }> {
  try {
    return { ok: true, data: await resumeDialog(await requireSession(), z.uuid().parse(offerId)) };
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}

const Resume = z.object({
  offerId: z.uuid(), price: Price, stock: z.number().int().min(1).max(100_000), legacyConsent: z.boolean(), acceptBelow: z.boolean(),
  seen: z.object({ price: z.number(), purchaseGross: z.number(), handlingTo: z.string().max(20).nullable() }),
});

/** Zatwierdzone wznowienie zakończonej oferty z nową ceną, czasem wysyłki i liczbą sztuk. Zwraca komunikat błędu albo null. */
export async function resumeOffer(raw: ResumeInput): Promise<string | null> {
  try {
    const err = await approveResume(await requireSession(), Resume.parse(raw));
    for (const p of ['/alerts', '/offers', '/']) revalidatePath(p);
    return err;
  } catch (e) {
    return e instanceof z.ZodError ? 'Podaj cenę większą od zera i co najmniej jedną sztukę.' : message(e);
  }
}

/** Decyzja „zostaw cenę z Allegro”. W Allegro nic się nie zmienia; pytanie wróci po kolejnej zmianie ceny albo gdy przez nowy koszt marża spadnie poniżej progu. */
export async function keepAllegroPrice(offerId: string, price: number): Promise<string | null> {
  try {
    const s = await requireSession();
    const admin = supabaseAdmin();
    const id = z.uuid().parse(offerId);
    const { data: cost } = await admin.from('offer_amazon').select('price').eq('offer_id', id).maybeSingle();
    const { data } = await admin.from('offers')
      .update({ price_manual_kept_at: new Date().toISOString(), price_manual_kept_by: s.userId, price_manual_kept_cost: cost?.price ?? null })
      .eq('id', id).in('allegro_account_id', s.accountIds).not('price_manual_at', 'is', null).eq('price_gross', Price.parse(price)).select('id');
    if (!data?.length) return 'Cena tej oferty zmieniła się w międzyczasie. Odśwież stronę.';
    revalidatePath('/alerts');
    return null;
  } catch (e) {
    return message(e);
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
