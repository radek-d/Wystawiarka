'use server';
// Zapis szkicu z kreatora. Nowy szkic trafia na konto wybrane w przełączniku; istniejący zostaje na swoim koncie.
import { cookies } from 'next/headers';
import { z } from 'zod';
import { ACCOUNT_COOKIE } from '@/lib/accounts';
import { AllegroError, categoryParameters } from '@/lib/allegroClient';
import { enforceFixedParameters } from '@/lib/allegroParams';
import { normalizeAmazonUrl } from '@/lib/amazonSource';
import { draftChecks } from '@/lib/draftChecks';
import { OfferContentSchema, validateOfferContent } from '@/lib/offerContent';
import { calculationSnapshot } from '@/lib/pricingServer';
import { HttpError, requireSession, supabaseServer } from '@/lib/supabase';

const Input = z.object({
  draftId: z.uuid().nullish(),
  expectedAccountId: z.uuid(), // konto pokazane na przycisku — ochrona przed zapisem na inne konto po przełączeniu w innej karcie
  submit: z.boolean().default(false),
  amazonUrl: z.string().max(2000).nullish(),
  sourceData: z.record(z.string(), z.unknown()).default({}),
  title: z.string().max(200).nullish(),
  content: OfferContentSchema.nullish(),
  category: z.object({ id: z.string().regex(/^\d{1,12}$/), name: z.string().max(300), path: z.string().max(1000), confirmed: z.boolean() }).nullish(),
  parameters: z.array(z.object({ id: z.string(), valuesIds: z.array(z.string()).optional(), values: z.array(z.string()).optional(), source: z.string().optional(), origin: z.enum(['user', 'ai', 'template']).optional() })).max(300).default([]),
  priceGross: z.number().positive().max(1_000_000).nullish(),
  purchaseGross: z.number().nonnegative().max(1_000_000).nullish(),
  purchaseCurrency: z.literal('PLN').nullish(),
  purchaseReadAt: z.iso.datetime({ offset: true }).nullish(), // zła data → błąd walidacji zamiast błędu bazy
  stock: z.number().int().min(0).max(10000).default(1),
});
export type SaveDraftInput = z.input<typeof Input>;

export type SaveResult =
  | { ok: true; draftId: string; accountId: string; status: string; updatedAt: string; calculationError: string | null; missing: string[] }
  | { ok: false; error: string };

export async function saveDraft(raw: SaveDraftInput): Promise<SaveResult> {
  try {
    const i = Input.parse(raw);
    const sb = await supabaseServer();

    let accountId: string;
    if (i.draftId) {
      const { data: d } = await sb.from('drafts').select('allegro_account_id').eq('id', i.draftId).maybeSingle();
      if (!d) return { ok: false, error: 'Nie znaleziono szkicu lub brak dostępu do jego konta' };
      accountId = d.allegro_account_id;
    } else {
      accountId = (await cookies()).get(ACCOUNT_COOKIE)?.value ?? i.expectedAccountId;
    }
    if (accountId !== i.expectedAccountId) {
      return { ok: false, error: 'Konto docelowe zmieniło się (przełączono konto w innej karcie). Odśwież kreator i sprawdź konto przed zapisem.' };
    }
    const session = await requireSession({ accountId });

    // Źródło Amazon (wspólne dla kont) — zapis lub odnalezienie po linku / rynku i ASIN.
    let amazonSourceId: string | null = null;
    let amazonUrl: string | null = null;
    const link = i.amazonUrl ? normalizeAmazonUrl(i.amazonUrl) : null;
    if (i.amazonUrl && !link) return { ok: false, error: 'Link Amazon jest nieprawidłowy (brak ASIN)' };
    if (link) {
      amazonUrl = link.url;
      const findSource = async () => {
        const { data: byAsin } = await sb.from('amazon_sources').select('id')
          .eq('marketplace', link.marketplace).eq('asin', link.asin).limit(1).maybeSingle();
        if (byAsin) return byAsin.id;
        const { data: byUrl } = await sb.from('amazon_sources').select('id')
          .eq('url_normalized', link.url).limit(1).maybeSingle();
        return byUrl?.id ?? null;
      };
      const existingId = await findSource();
      if (existingId) {
        amazonSourceId = existingId;
      } else {
        const { data: created, error } = await sb.from('amazon_sources').insert({
          marketplace: link.marketplace, asin: link.asin, url_normalized: link.url, created_by: session.userId,
          last_price: i.purchaseGross ?? null, currency: i.purchaseGross != null ? 'PLN' : null, price_read_at: i.purchaseReadAt ?? null,
        }).select('id').single();
        if (error) {
          if (error.code === '23505') {
            const racedId = await findSource();
            if (!racedId) return { ok: false, error: 'Nie udało się zapisać źródła Amazon' };
            amazonSourceId = racedId;
          } else {
            return { ok: false, error: 'Nie udało się zapisać źródła Amazon' };
          }
        } else {
          amazonSourceId = created.id;
        }
      }
    }

    // Kalkulacja liczona na serwerze z prowizją z Allegro.
    let calculation = null;
    let calculationError: string | null = null;
    if (i.category?.id && i.priceGross && i.purchaseGross != null) {
      try {
        calculation = await calculationSnapshot(accountId, i.category.id, i.priceGross, i.purchaseGross);
      } catch (e) {
        calculationError = e instanceof HttpError ? e.message : 'Nie udało się pobrać prowizji z Allegro';
      }
    }

    // Stałe parametry (Stan, Marka, Stan opakowania) przy każdym zapisie z kategorią — także bez AI i gdy formularz nie zdążył ich wczytać.
    const defs = i.category ? await categoryParameters(accountId, i.category.id).catch(() => []) : [];
    const parameters = enforceFixedParameters(defs, i.parameters);

    const checks = await draftChecks(accountId, i.category?.id ?? null, defs, parameters);

    const title = i.content?.title ?? i.title ?? null;
    const row = {
      amazon_source_id: amazonSourceId, amazon_url: amazonUrl, source_data: { ...i.sourceData, ...checks },
      title, content: i.content ?? null,
      category_id: i.category?.id ?? null, category_name: i.category?.name ?? null, category_path: i.category?.path ?? null,
      category_confirmed: i.category?.confirmed ?? false,
      parameters, price_gross: i.priceGross ?? null,
      purchase_gross: i.purchaseGross ?? null, purchase_currency: i.purchaseGross != null ? 'PLN' : null,
      purchase_read_at: i.purchaseReadAt ?? null, stock: i.stock, calculation,
      status: i.submit ? 'PENDING_APPROVAL' : 'DRAFT',
      // Zapis z kreatora zastępuje stary błąd (np. o poprzednim EAN); nowy pojawi się przy kolejnej próbie utworzenia oferty.
      last_error: null,
    };

    let saved;
    if (i.draftId) {
      const { data, error } = await sb.from('drafts').update(row).eq('id', i.draftId).select('id, status, updated_at').single();
      if (error) return { ok: false, error: error.message.includes('po akceptacji') ? 'Szkic został już zaakceptowany i nie można go edytować' : 'Nie udało się zapisać szkicu' };
      saved = data;
    } else {
      const { data, error } = await sb.from('drafts').insert({ ...row, allegro_account_id: accountId }).select('id, status, updated_at').single();
      if (error) return { ok: false, error: 'Nie udało się utworzyć szkicu' };
      saved = data;
      await sb.from('work_events').insert({ allegro_account_id: accountId, draft_id: data.id, kind: amazonUrl ? 'import' : 'draft_created', user_id: session.userId });
    }

    const missing: string[] = [];
    if (!title) missing.push('tytuł');
    if (!i.content) missing.push('opis');
    else if (validateOfferContent(i.content, { brand: (i.sourceData.brand as string) ?? null }).length) missing.push('opis zgodny z zasadami');
    if (!i.category?.confirmed) missing.push('potwierdzona kategoria');
    if (!i.priceGross) missing.push('cena');
    if (i.purchaseGross == null) missing.push('koszt zakupu');
    if (!calculation) missing.push('kalkulacja z prowizją');
    if (checks.missingParams.length) missing.push(`parametry: ${checks.missingParams.join(', ')}`);
    if (checks.eanConflict) missing.push('właściwy EAN (obecny należy do innego produktu)');
    return { ok: true, draftId: saved.id, accountId, status: saved.status, updatedAt: saved.updated_at, calculationError, missing };
  } catch (e) {
    if (e instanceof z.ZodError) return { ok: false, error: 'Nieprawidłowe dane formularza' };
    if (e instanceof HttpError || e instanceof AllegroError) return { ok: false, error: e.message };
    console.error('saveDraft', e instanceof Error ? e.message : e);
    return { ok: false, error: 'Nieoczekiwany błąd zapisu' };
  }
}

/** Potwierdzenie ręcznego przeglądu zestawu zdjęć w wersji, którą pracownik widział (nie późniejszej). */
export async function confirmImages(draftId: string, expectedVersion: number): Promise<{ ok: boolean; error?: string; code?: 'STALE' }> {
  try {
    await requireSession();
    const id = z.uuid().parse(draftId);
    const ver = z.number().int().nonnegative().parse(expectedVersion);
    const sb = await supabaseServer();
    const { error } = await sb.rpc('confirm_image_review', { p_draft: id, p_expected_version: ver });
    if (!error) return { ok: true };
    if (error.message.startsWith('STALE:')) return { ok: false, code: 'STALE', error: error.message.slice(6).trim() };
    if (/dostępu|zdjęć|szkic|status|przegląd/i.test(error.message)) return { ok: false, error: error.message };
    return { ok: false, error: 'Nie udało się potwierdzić przeglądu zdjęć' };
  } catch (e) {
    if (e instanceof z.ZodError) return { ok: false, error: 'Nieprawidłowe dane żądania' };
    if (e instanceof HttpError) return { ok: false, error: e.message };
    return { ok: false, error: 'Nieoczekiwany błąd' };
  }
}

/** Zdjęcia szkicu z krótkotrwałymi adresami podglądu (prywatny magazyn). */
export async function draftImages(draftId: string) {
  await requireSession();
  const id = z.uuid().parse(draftId);
  const sb = await supabaseServer();
  // Wersja przed zdjęciami: zmiana w międzyczasie da STALE przy potwierdzeniu, a nie potwierdzenie niewidzianych zdjęć.
  const { data: d } = await sb.from('drafts').select('image_set_version').eq('id', id).maybeSingle();
  const [{ data: imgs }, { data: rev }] = await Promise.all([
    sb.from('draft_images').select('id, position, storage_path, original_path, source, source_url').eq('draft_id', id).order('position'),
    sb.from('image_reviews').select('image_set_version, reviewed_by, reviewed_at, profiles(full_name)').eq('draft_id', id).order('reviewed_at', { ascending: false }).limit(1).maybeSingle(),
  ]);
  const edited = (imgs ?? []).filter((i) => i.original_path && i.original_path !== i.storage_path);
  const paths = [...(imgs ?? []).map((i) => i.storage_path), ...edited.map((i) => i.original_path!)];
  const { data: signed } = paths.length ? await sb.storage.from('product-images').createSignedUrls(paths, 3600) : { data: [] };
  const n0 = (imgs ?? []).length;
  const review = rev && d && rev.image_set_version === d.image_set_version ? rev : null;
  return {
    images: (imgs ?? []).map((i, n) => ({
      ...i, original_path: undefined, url: signed?.[n]?.signedUrl ?? null,
      originalUrl: edited.includes(imgs![n]) ? signed?.[n0 + edited.indexOf(imgs![n])]?.signedUrl ?? null : null,
    })),
    imageSetVersion: d?.image_set_version ?? 0,
    review: review ? { at: review.reviewed_at, by: (review.profiles as unknown as { full_name: string | null } | null)?.full_name ?? null } : null,
  };
}
