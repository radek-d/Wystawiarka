'use server';
// Karta produktu: wspólny wariant dla ofert obu kont i jego źródła Amazon. Żadna z tych akcji nie zmienia ofert w Allegro.
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { normalizeAmazonUrl } from '@/lib/amazonSource';
import { HttpError, requireSession, supabaseAdmin, type Session } from '@/lib/supabase';

export type ActionResult = { ok: true } | { ok: false; error: string };
const fail = (e: unknown): { ok: false; error: string } =>
  ({ ok: false, error: e instanceof HttpError ? e.message : e instanceof z.ZodError ? 'Sprawdź wpisane dane' : 'Nieoczekiwany błąd' });

async function offerRow(s: Session, id: string) {
  const { data } = await supabaseAdmin().from('offers').select('id, allegro_account_id, allegro_offer_id, title, product_id, amazon_url').eq('id', z.uuid().parse(id)).maybeSingle();
  if (!data || !s.accountIds.includes(data.allegro_account_id)) throw new HttpError(404, 'Nie znaleziono oferty');
  return data;
}

/** Karta łączy oferty obu kont, więc zmienia ją osoba z dostępem do wszystkich kont, których oferty już na niej są. */
async function editableProduct(s: Session, id: string) {
  const admin = supabaseAdmin();
  const productId = z.uuid().parse(id);
  const [{ data: p }, { data: offers }] = await Promise.all([
    admin.from('products').select('id').eq('id', productId).maybeSingle(),
    admin.from('offers').select('id, allegro_account_id').eq('product_id', productId),
  ]);
  if (!p) throw new HttpError(404, 'Nie znaleziono karty produktu');
  if ((offers ?? []).some((o) => !s.accountIds.includes(o.allegro_account_id))) throw new HttpError(403, 'Karta zawiera oferty konta, do którego nie masz dostępu');
  return { productId, offers: offers ?? [] };
}

/** Otwiera kartę oferty albo ją tworzy. Gdy ten sam link Amazon ma już kartę, zwraca ją z prośbą o ręczne potwierdzenie wariantu. */
export async function openProductCard(offerId: string): Promise<{ ok: true; href: string } | { ok: false; error: string }> {
  try {
    const s = await requireSession();
    const offer = await offerRow(s, offerId);
    if (offer.product_id) return { ok: true, href: `/products/${offer.product_id}` };
    const admin = supabaseAdmin();
    const { data: source } = offer.amazon_url
      ? await admin.from('amazon_sources').select('id, product_id').eq('url_normalized', offer.amazon_url).maybeSingle()
      : { data: null };
    if (source?.product_id) return { ok: true, href: `/products/${source.product_id}?link=${offer.id}` };

    const { data: p, error } = await admin.from('products').insert({ name: (offer.title ?? offer.allegro_offer_id).slice(0, 300), created_by: s.userId }).select('id').single();
    if (error || !p) return { ok: false, error: 'Nie udało się utworzyć karty produktu' };
    // Warunek product_id is null: równoległe kliknięcie nie przepnie oferty na drugą kartę.
    const { data: linked } = await admin.from('offers').update({ product_id: p.id }).eq('id', offer.id).is('product_id', null).select('id');
    if (!linked?.length) {
      await admin.from('products').delete().eq('id', p.id);
      return { ok: true, href: `/products/${(await offerRow(s, offerId)).product_id}` };
    }
    const link = offer.amazon_url ? normalizeAmazonUrl(offer.amazon_url) : null;
    if (source) await admin.from('amazon_sources').update({ product_id: p.id, role: 'primary' }).eq('id', source.id);
    else if (link) await admin.from('amazon_sources').insert({ product_id: p.id, marketplace: link.marketplace, asin: link.asin, url_normalized: link.url, role: 'primary', created_by: s.userId });
    return { ok: true, href: `/products/${p.id}` };
  } catch (e) {
    return fail(e);
  }
}

const Card = z.object({
  name: z.string().trim().min(1).max(300), model: z.string().trim().max(120), variant: z.string().trim().max(200),
  ean: z.string().trim().regex(/^(\d{8,14})?$/), packQuantity: z.number().int().min(1).max(10_000),
});

export async function saveProductCard(id: string, raw: z.infer<typeof Card>): Promise<ActionResult> {
  try {
    const s = await requireSession();
    const v = Card.parse(raw);
    const { productId } = await editableProduct(s, id);
    const { error } = await supabaseAdmin().from('products').update({
      name: v.name, model: v.model || null, variant: v.variant || null, ean: v.ean || null, pack_quantity: v.packQuantity,
      updated_by: s.userId, updated_at: new Date().toISOString(),
    }).eq('id', productId);
    if (error) return { ok: false, error: 'Nie udało się zapisać karty' };
    revalidatePath(`/products/${productId}`);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export type LinkCandidate = { id: string; allegroOfferId: string; title: string; accountName: string; status: string | null; priceGross: number | null };

/** Oferty bez karty, do powiązania: po numerze lub fragmencie nazwy, ze wszystkich kont użytkownika. */
export async function findOffersToLink(q: string): Promise<{ ok: true; offers: LinkCandidate[] } | { ok: false; error: string }> {
  try {
    const s = await requireSession();
    const text = q.trim().slice(0, 120).replace(/[%_,()*"\\]/g, ' ').trim();
    if (text.length < 3) return { ok: false, error: 'Wpisz co najmniej 3 znaki nazwy lub numer oferty' };
    const { data } = await supabaseAdmin().from('offers').select('id, allegro_offer_id, title, allegro_account_id, status, price_gross')
      .in('allegro_account_id', s.accountIds).is('product_id', null).neq('status', 'DELETED')
      .or(`title.ilike.%${text}%,allegro_offer_id.eq.${text.replace(/\D/g, '') || '0'}`).limit(20);
    return {
      ok: true,
      offers: (data ?? []).map((o) => ({
        id: o.id, allegroOfferId: o.allegro_offer_id, title: o.title ?? o.allegro_offer_id, status: o.status,
        accountName: s.accounts.find((a) => a.id === o.allegro_account_id)?.name ?? '—', priceGross: o.price_gross != null ? Number(o.price_gross) : null,
      })),
    };
  } catch (e) {
    return fail(e);
  }
}

/** Powiązanie potwierdza człowiek: ten sam model, wariant i liczba sztuk. Od tej chwili ceny obu ofert można zmieniać razem. */
export async function linkOffer(productId: string, offerId: string, confirmed: boolean): Promise<ActionResult> {
  try {
    const s = await requireSession();
    if (confirmed !== true) return { ok: false, error: 'Potwierdź, że to ten sam model, wariant i liczba sztuk.' };
    const card = await editableProduct(s, productId);
    const offer = await offerRow(s, offerId);
    const admin = supabaseAdmin();
    const { data } = await admin.from('offers').update({ product_id: card.productId }).eq('id', offer.id).is('product_id', null).select('id');
    if (!data?.length) return { ok: false, error: 'Ta oferta ma już kartę produktu. Najpierw ją odłącz.' };
    await admin.from('approvals').insert({ subject_type: 'product_link', subject_id: offer.id, allegro_account_id: offer.allegro_account_id, approved_by: s.userId, scope: { product_id: card.productId, linked: true } });
    revalidatePath(`/products/${card.productId}`);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function unlinkOffer(productId: string, offerId: string): Promise<ActionResult> {
  try {
    const s = await requireSession();
    const card = await editableProduct(s, productId);
    const offer = await offerRow(s, offerId);
    if (offer.product_id !== card.productId) return { ok: false, error: 'Ta oferta nie należy do tej karty' };
    const admin = supabaseAdmin();
    const { error } = await admin.from('offers').update({ product_id: null }).eq('id', offer.id);
    if (error) return { ok: false, error: 'Nie udało się odłączyć oferty' };
    await admin.from('approvals').insert({ subject_type: 'product_link', subject_id: offer.id, allegro_account_id: offer.allegro_account_id, approved_by: s.userId, scope: { product_id: card.productId, linked: false } });
    revalidatePath(`/products/${card.productId}`);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** Nowy link jako źródło zapasowe (kandydat). Głównym robi go dopiero osobne zatwierdzenie. */
export async function addSource(productId: string, url: string): Promise<ActionResult> {
  try {
    const s = await requireSession();
    const card = await editableProduct(s, productId);
    const link = normalizeAmazonUrl(z.string().max(2000).parse(url));
    if (!link) return { ok: false, error: 'Nieprawidłowy link Amazon — wklej link do karty produktu (z /dp/ i ASIN).' };
    const admin = supabaseAdmin();
    const { data: existing } = await admin.from('amazon_sources').select('id, product_id').eq('url_normalized', link.url).maybeSingle();
    if (existing?.product_id) return { ok: false, error: existing.product_id === card.productId ? 'Ten link jest już na karcie' : 'Ten link należy do innej karty produktu' };
    const { error } = existing
      ? await admin.from('amazon_sources').update({ product_id: card.productId, role: 'backup' }).eq('id', existing.id)
      : await admin.from('amazon_sources').insert({ product_id: card.productId, marketplace: link.marketplace, asin: link.asin, url_normalized: link.url, role: 'backup', created_by: s.userId });
    if (error) return { ok: false, error: 'Nie udało się dodać linku' };
    revalidatePath(`/products/${card.productId}`);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/**
 * Zmiana źródła głównego (szefostwo i administrator): wszystkie oferty karty dostają nowy link do odczytu kosztu.
 * Poprzednie źródło zostaje na karcie jako zapasowe albo zakończone. Zwraca oferty do ponownego odczytu ceny.
 */
export async function setPrimarySource(productId: string, sourceId: string, endPrevious: boolean): Promise<{ ok: true; offerIds: string[]; url: string } | { ok: false; error: string }> {
  try {
    const s = await requireSession({ fullAccess: true });
    const card = await editableProduct(s, productId);
    const admin = supabaseAdmin();
    const { data: source } = await admin.from('amazon_sources').select('id, url_normalized, role').eq('id', z.uuid().parse(sourceId)).eq('product_id', card.productId).maybeSingle();
    if (!source) return { ok: false, error: 'Nie znaleziono źródła na tej karcie' };
    if (source.role === 'primary') return { ok: false, error: 'To źródło jest już główne' };
    for (const accountId of new Set(card.offers.map((o) => o.allegro_account_id))) {
      const { error } = await admin.from('approvals').insert({
        subject_type: 'source_change', subject_id: card.productId, allegro_account_id: accountId, approved_by: s.userId,
        scope: { source_id: source.id, url: source.url_normalized, end_previous: endPrevious === true, offer_ids: card.offers.filter((o) => o.allegro_account_id === accountId).map((o) => o.id) },
      });
      if (error) return { ok: false, error: 'Nie udało się zapisać decyzji — źródło bez zmian.' };
    }
    const ids = card.offers.map((o) => o.id);
    if (ids.length) {
      const { error } = await admin.from('offers').update({ amazon_url: source.url_normalized, amazon_source_id: source.id }).in('id', ids);
      if (error) return { ok: false, error: 'Nie udało się zmienić źródła ofert. Spróbuj ponownie.' };
      // Koszt ze starego źródła przestaje być podstawą ceny do czasu nowego odczytu.
      await admin.from('offer_amazon').update({ price_read_at: null }).in('offer_id', ids);
    }
    await admin.from('amazon_sources').update({ role: endPrevious === true ? 'ended' : 'backup' }).eq('product_id', card.productId).eq('role', 'primary');
    await admin.from('amazon_sources').update({ role: 'primary' }).eq('id', source.id);
    revalidatePath(`/products/${card.productId}`);
    return { ok: true, offerIds: ids, url: source.url_normalized };
  } catch (e) {
    return fail(e);
  }
}

export async function endSource(productId: string, sourceId: string): Promise<ActionResult> {
  try {
    const s = await requireSession({ fullAccess: true });
    const card = await editableProduct(s, productId);
    const { data } = await supabaseAdmin().from('amazon_sources').update({ role: 'ended' })
      .eq('id', z.uuid().parse(sourceId)).eq('product_id', card.productId).eq('role', 'backup').select('id');
    if (!data?.length) return { ok: false, error: 'Zakończyć można tylko źródło zapasowe. Najpierw wybierz inne źródło główne.' };
    revalidatePath(`/products/${card.productId}`);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
