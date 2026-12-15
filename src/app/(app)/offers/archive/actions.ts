'use server';
// Archiwum rejestru: ukrywa wpis w panelu i przywraca go z historią. Stanu oferty w Allegro nie zmienia.
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { allegro, AllegroError } from '@/lib/allegroClient';
import { ConfigError, HttpError, requireSession, supabaseAdmin } from '@/lib/supabase';

const message = (e: unknown) => (e instanceof HttpError || e instanceof ConfigError ? e.message : e instanceof z.ZodError ? 'Podaj powód (od 3 do 300 znaków)' : 'Nieoczekiwany błąd');
const SNAPSHOT = 'id, allegro_account_id, allegro_offer_id, title, status, price_gross, category_id, amazon_url, amazon_source_id, product_id, draft_id, image_url, handling_time, archived_at';

async function row(id: string) {
  const s = await requireSession({ fullAccess: true });
  const { data } = await supabaseAdmin().from('offers').select(`${SNAPSHOT}, archive_snapshot`).eq('id', z.uuid().parse(id)).maybeSingle();
  if (!data || !s.accountIds.includes(data.allegro_account_id)) throw new HttpError(404, 'Nie znaleziono oferty');
  return { s, offer: data };
}

export async function archiveOffer(id: string, reason: string): Promise<string | null> {
  try {
    const why = z.string().trim().min(3).max(300).parse(reason);
    const { s, offer } = await row(id);
    if (offer.archived_at) return 'Ta oferta jest już w archiwum';
    const admin = supabaseAdmin();
    const { error: apErr } = await admin.from('approvals').insert({
      subject_type: 'offer_archive', subject_id: offer.id, allegro_account_id: offer.allegro_account_id, approved_by: s.userId, scope: { allegro_offer_id: offer.allegro_offer_id, reason: why, status: offer.status },
    });
    if (apErr) return 'Nie udało się zapisać decyzji. Spróbuj ponownie.';
    const { data } = await admin.from('offers').update({ archived_at: new Date().toISOString(), archived_by: s.userId, archive_reason: why, archive_snapshot: { ...offer, archive_snapshot: undefined } })
      .eq('id', offer.id).is('archived_at', null).select('id');
    if (!data?.length) return 'Nie udało się przenieść oferty do archiwum';
    for (const p of ['/offers', '/offers/archive', '/']) revalidatePath(p);
    return null;
  } catch (e) {
    return message(e);
  }
}

export type ArchiveCompare = { then: { title: string; price: number | null; status: string | null }; now: { title: string; price: number | null; status: string | null } };

async function live(accountId: string, number: string, fallback: ArchiveCompare['now']): Promise<ArchiveCompare['now']> {
  try {
    const { data } = await allegro<{ name?: string; sellingMode?: { price?: { amount?: string } }; publication?: { status?: string } }>(accountId, `/sale/product-offers/${encodeURIComponent(number)}`);
    return { title: data.name ?? fallback.title, price: data.sellingMode?.price?.amount != null ? Number(data.sellingMode.price.amount) : null, status: data.publication?.status ?? null };
  } catch (e) {
    if (e instanceof AllegroError && e.status === 404) return { ...fallback, status: 'DELETED' };
    throw e;
  }
}

const saved = (o: { title: string | null; price_gross: number | string | null; status: string | null; allegro_offer_id: string }) =>
  ({ title: o.title ?? o.allegro_offer_id, price: o.price_gross != null ? Number(o.price_gross) : null, status: o.status });

/** Porównanie wersji zapisanej przy archiwizacji z aktualnym stanem w Allegro (tylko odczyt). */
export async function compareArchived(id: string): Promise<{ ok: true; compare: ArchiveCompare } | { ok: false; error: string }> {
  try {
    const { offer } = await row(id);
    const snapshot = offer.archive_snapshot as Parameters<typeof saved>[0] | null;
    return { ok: true, compare: { then: saved(snapshot ?? offer), now: await live(offer.allegro_account_id, offer.allegro_offer_id, saved(offer)) } };
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}

/** Przywraca ten sam wpis (linki, karta, historia) i zapisuje w nim aktualny stan z Allegro. Oferty nie wznawia. */
export async function restoreOffer(id: string): Promise<string | null> {
  try {
    const { s, offer } = await row(id);
    if (!offer.archived_at) return 'Ta oferta jest już w rejestrze';
    const now = await live(offer.allegro_account_id, offer.allegro_offer_id, saved(offer));
    const admin = supabaseAdmin();
    const { error: apErr } = await admin.from('approvals').insert({
      subject_type: 'offer_restore', subject_id: offer.id, allegro_account_id: offer.allegro_account_id, approved_by: s.userId, scope: { allegro_offer_id: offer.allegro_offer_id, archived_at: offer.archived_at, state: now },
    });
    if (apErr) return 'Nie udało się zapisać decyzji. Spróbuj ponownie.';
    const { error } = await admin.from('offers').update({
      archived_at: null, archived_by: null, archive_reason: null, archive_snapshot: null, title: now.title, price_gross: now.price, status: now.status, updated_at: new Date().toISOString(),
    }).eq('id', offer.id);
    if (error) return 'Nie udało się przywrócić oferty';
    for (const p of ['/offers', '/offers/archive', '/']) revalidatePath(p);
    return null;
  } catch (e) {
    return message(e);
  }
}
