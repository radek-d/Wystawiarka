'use server';
// Decyzje w kolejce szkiców: akceptacja (pojedyncza lub grupowa) z utworzeniem nieaktywnej oferty w Allegro,
// zwrot do poprawy z powodem, sprawdzenie stanu operacji w Allegro.
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { confirmPendingCreate, createOfferFromDraft } from '@/lib/offerPublisher';
import { ConfigError, HttpError, requireSession, supabaseAdmin, supabaseServer } from '@/lib/supabase';

const Items = z.array(z.object({ id: z.uuid(), updatedAt: z.string(), price: z.number() })).min(1).max(50);

export type ItemResult = { id: string; ok: boolean; status?: string; offerId?: string; error?: string };

const message = (e: unknown) =>
  e instanceof HttpError || e instanceof ConfigError ? e.message : e instanceof Error && /STALE|braki|przegląd|status|dostępu/.test(e.message) ? e.message.replace(/^STALE:\s*/, '') : 'Nieoczekiwany błąd';

/** Szkice tworzone w jednym wywołaniu: każdy to do 16 zdjęć wysyłanych do Allegro, a akcja serwera ma ograniczony czas. */
const BATCH_LIMIT = 10;

export async function approveDrafts(raw: z.input<typeof Items>): Promise<ItemResult[]> {
  const items = Items.parse(raw);
  await requireSession();
  const sb = await supabaseServer();
  const out: ItemResult[] = [];
  for (const it of items.slice(0, BATCH_LIMIT)) {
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
  for (const it of items.slice(BATCH_LIMIT)) {
    out.push({ id: it.id, ok: false, error: `Nie zaakceptowano: najwyżej ${BATCH_LIMIT} szkiców naraz — zaznacz ten szkic w kolejnej partii.` });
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

/** Usunięcie szkicu bez oferty w Allegro. Kto może, rozstrzyga RLS (autor albo szefostwo); zdjęcia znikają z magazynu. */
export async function deleteDraft(id: string): Promise<{ ok: boolean; error?: string }> {
  await requireSession();
  const draftId = z.uuid().parse(id);
  const sb = await supabaseServer();
  const { data: imgs } = await sb.from('draft_images').select('storage_path, original_path').eq('draft_id', draftId);
  const { data: gone, error } = await sb.from('drafts').delete().eq('id', draftId).select('id');
  if (error || !gone?.length) return { ok: false, error: 'Nie możesz usunąć tego szkicu (ma już ofertę w Allegro, jest w trakcie tworzenia albo nie jest Twój).' };
  const paths = [...new Set((imgs ?? []).flatMap((i) => [i.storage_path, i.original_path]).filter((p): p is string => !!p))];
  if (paths.length) await supabaseAdmin().storage.from('product-images').remove(paths);
  revalidatePath('/drafts');
  return { ok: true };
}
