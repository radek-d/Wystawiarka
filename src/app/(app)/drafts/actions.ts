'use server';
// Decyzje w kolejce szkiców: akceptacja (pojedyncza lub grupowa) z utworzeniem nieaktywnej oferty w Allegro,
// zwrot do poprawy z powodem, sprawdzenie stanu operacji w Allegro.
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { confirmPendingCreate, createOfferFromDraft } from '@/lib/offerPublisher';
import { ConfigError, HttpError, requireSession, supabaseServer } from '@/lib/supabase';

const Items = z.array(z.object({ id: z.uuid(), updatedAt: z.string(), price: z.number() })).min(1).max(50);

export type ItemResult = { id: string; ok: boolean; status?: string; offerId?: string; error?: string };

const message = (e: unknown) =>
  e instanceof HttpError || e instanceof ConfigError ? e.message : e instanceof Error && /STALE|braki|przegląd|status|dostępu/.test(e.message) ? e.message.replace(/^STALE:\s*/, '') : 'Nieoczekiwany błąd';

export async function approveDrafts(raw: z.input<typeof Items>): Promise<ItemResult[]> {
  const items = Items.parse(raw);
  await requireSession();
  const sb = await supabaseServer();
  const out: ItemResult[] = [];
  for (const it of items) {
    // RPC sprawdza dostęp do konta, kompletność, przegląd zdjęć i aktualność danych widzianych przy decyzji.
    const { error } = await sb.rpc('approve_draft', { p_draft: it.id, p_expected_updated_at: it.updatedAt, p_price: it.price });
    if (error) { out.push({ id: it.id, ok: false, error: message(new Error(error.message)) }); continue; }
    try {
      const r = await createOfferFromDraft(it.id);
      out.push({ id: it.id, ok: !r.error, status: r.status, offerId: r.offerId, error: r.error });
    } catch (e) {
      out.push({ id: it.id, ok: false, status: 'APPROVED', error: `Zaakceptowano, ale nie utworzono oferty: ${message(e)}` });
    }
  }
  revalidatePath('/drafts');
  return out;
}

const Reason = z.enum(['images', 'category', 'parameters', 'price', 'content', 'other']);

export async function returnForFix(id: string, reason: z.infer<typeof Reason>): Promise<{ ok: boolean; error?: string }> {
  await requireSession();
  const sb = await supabaseServer();
  const { error } = await sb.rpc('return_draft_for_fix', { p_draft: z.uuid().parse(id), p_reason: Reason.parse(reason) });
  revalidatePath('/drafts');
  return error ? { ok: false, error: error.message } : { ok: true };
}

/** Ponowienie lub sprawdzenie operacji w Allegro (zachowuje identyfikator i zakres zatwierdzonej operacji). */
export async function checkAllegroState(id: string): Promise<ItemResult> {
  const sb = await supabaseServer();
  const { data: d } = await sb.from('drafts').select('allegro_account_id, status').eq('id', z.uuid().parse(id)).maybeSingle();
  if (!d) return { id, ok: false, error: 'Nie znaleziono szkicu' };
  try {
    await requireSession({ accountId: d.allegro_account_id });
    const r = d.status === 'APPROVED' ? await createOfferFromDraft(id) : await confirmPendingCreate(id);
    revalidatePath('/drafts');
    return { id, ok: !r.error, status: r.status, offerId: r.offerId, error: r.error };
  } catch (e) {
    return { id, ok: false, error: message(e) };
  }
}
