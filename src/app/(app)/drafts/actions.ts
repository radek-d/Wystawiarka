'use server';
// Decyzje w kolejce szkiców: akceptacja (pojedyncza lub grupowa) z utworzeniem i wystawieniem oferty w Allegro,
// zwrot do poprawy z powodem, sprawdzenie stanu operacji w Allegro.
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { allegro, AllegroError, categoryParameters, productsByGtin } from '@/lib/allegroClient';
import { autoMatchParameters, enforceFixedParameters, extractEanFromParams, isValidGtin, normalizeGtin, type ParamValue } from '@/lib/allegroParams';
import { applyEanToParameters, applyParamInputs, canResume, fillEmpty, parseAutoQueue, parseBatchAmazonUrls, QUEUE_STALE_MS } from '@/lib/autoQueueHelpers';
import { confirmPendingCreate, createOfferFromDraft } from '@/lib/offerPublisher';
import { APPROVE_LIMIT } from '@/lib/status';
import { DELIVERY_REFRESH_HOURS, recordDelivery } from '@/lib/deliverySync';
import { draftChecks } from '@/lib/draftChecks';
import { eanConflictText, findEanConflict, type CatalogProduct } from '@/lib/eanCatalog';
import { ExtensionAmazonPayloadSchema, normalizeAmazonUrl, normalizeExtensionProduct, parsePrice } from '@/lib/amazonSource';
import { normalizeSourceUrl } from '@/lib/shopSource';
import { claimChecks } from '@/lib/amazonSources';
import { OfferContentSchema, validateOfferContent, type OfferContent, type ProductFacts } from '@/lib/offerContent';
import { recordOfferAmazon } from '@/lib/offerAmazonSync';
import { calculationSnapshot, type CalculationSnapshot } from '@/lib/pricingServer';
import { isUnavailable, unavailableOnCard } from '@/lib/priceRules';
import { ConfigError, HttpError, requireSession, supabaseAdmin, supabaseServer } from '@/lib/supabase';

const Items = z.array(z.object({ id: z.uuid(), updatedAt: z.string(), price: z.number() })).min(1).max(50);

export type ItemResult = { id: string; ok: boolean; status?: string; offerId?: string; error?: string };

const message = (e: unknown) =>
  e instanceof HttpError || e instanceof ConfigError ? e.message : e instanceof Error && /STALE|braki|przegląd|status|dostępu/.test(e.message) ? e.message.replace(/^STALE:\s*/, '') : 'Nieoczekiwany błąd';

export async function approveDrafts(raw: z.input<typeof Items>): Promise<ItemResult[]> {
  const items = Items.parse(raw);
  await requireSession();
  const sb = await supabaseServer();
  const out: ItemResult[] = [];
  for (const it of items.slice(0, APPROVE_LIMIT)) {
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
  for (const it of items.slice(APPROVE_LIMIT)) {
    out.push({ id: it.id, ok: false, error: `Nie zaakceptowano: najwyżej ${APPROVE_LIMIT} szkiców naraz — zaznacz ten szkic w kolejnej partii.` });
  }
  revalidatePath('/drafts');
  return out;
}

const Reason = z.enum(['images', 'category', 'parameters', 'price', 'content', 'other']);

/** Zaznaczone szkice w jednym wywołaniu; każdy ma osobny wynik, więc błąd jednego nie zatrzymuje pozostałych. */
const DraftIds = z.array(z.uuid()).min(1).max(200);

export async function returnForFix(ids: string[], reason: z.infer<typeof Reason>): Promise<ItemResult[]> {
  await requireSession();
  const p_reason = Reason.parse(reason);
  const sb = await supabaseServer();
  const out: ItemResult[] = [];
  for (const id of DraftIds.parse(ids)) {
    const { error } = await sb.rpc('return_draft_for_fix', { p_draft: id, p_reason });
    out.push(error ? { id, ok: false, error: message(new Error(error.message)) } : { id, ok: true });
  }
  revalidatePath('/drafts');
  return out;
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

const STORAGE_PATH_RE = /^[0-9a-f-]+\/[0-9a-f-]+\/[0-9a-f-]+\.jpg$/i;

export async function deleteDrafts(ids: string[]): Promise<ItemResult[]> {
  await requireSession();
  const out: ItemResult[] = [];
  for (const id of DraftIds.parse(ids)) {
    try {
      out.push({ id, ...(await deleteDraft(id)) });
    } catch (e) {
      out.push({ id, ok: false, error: message(e) });
    }
  }
  revalidatePath('/drafts');
  return out;
}

/** Usunięcie szkicu bez oferty w Allegro. Kto może, rozstrzyga RLS (autor albo szefostwo); zdjęcia znikają z magazynu. */
async function deleteDraft(id: string): Promise<{ ok: boolean; error?: string }> {
  const session = await requireSession();
  const draftId = z.uuid().parse(id);
  const sb = await supabaseServer();
  const { data: imgs } = await sb.from('draft_images').select('storage_path, original_path').eq('draft_id', draftId);
  const { data: draft } = await sb.from('drafts').select('allegro_account_id, allegro_offer_id, created_by, status').eq('id', draftId).maybeSingle();
  if (draft?.allegro_offer_id) {
    // Szkic z ofertą: usuwamy tylko, gdy Allegro potwierdzi, że oferty już nie ma (np. usunięta ręcznie w Allegro).
    const gone = await removeDraftOfDeletedOffer(session, draftId, draft);
    if (!gone.ok) return gone;
  } else {
    const { data: gone, error } = await sb.from('drafts').delete().eq('id', draftId).select('id');
    if (error || !gone?.length) return { ok: false, error: 'Nie możesz usunąć tego szkicu (jest w trakcie tworzenia albo nie jest Twój).' };
  }
  const validPaths = [...new Set((imgs ?? []).flatMap((i) => [i.storage_path, i.original_path]).filter((p): p is string => !!p && STORAGE_PATH_RE.test(p)))];
  if (validPaths.length) await sb.storage.from('product-images').remove(validPaths);
  return { ok: true };
}

async function removeDraftOfDeletedOffer(
  session: { userId: string; fullAccess: boolean },
  draftId: string,
  draft: { allegro_account_id: string; allegro_offer_id: string; created_by: string | null; status: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireSession({ accountId: draft.allegro_account_id });
  if (!session.fullAccess && draft.created_by !== session.userId) return { ok: false, error: 'Możesz usunąć tylko swój szkic.' };
  if (['APPROVED', 'CREATING', 'UNCERTAIN', 'PENDING_PUBLISH'].includes(draft.status)) return { ok: false, error: 'Szkic jest w trakcie operacji w Allegro — poczekaj na jej wynik.' };
  try {
    await allegro(draft.allegro_account_id, `/sale/product-offers/${encodeURIComponent(draft.allegro_offer_id)}`);
    return { ok: false, error: `Oferta ${draft.allegro_offer_id} nadal istnieje w Allegro. Usuń ją najpierw w Allegro (albo w rejestrze ofert), potem usuń szkic.` };
  } catch (e) {
    if (!(e instanceof AllegroError && e.status === 404)) return { ok: false, error: `Nie udało się sprawdzić oferty w Allegro: ${message(e)}` };
  }
  const admin = supabaseAdmin();
  // Wpis w rejestrze ofert zostaje (z historią), tylko bez powiązania ze szkicem.
  await admin.from('offers').update({ status: 'DELETED', draft_id: null, updated_at: new Date().toISOString() })
    .eq('allegro_account_id', draft.allegro_account_id).eq('allegro_offer_id', draft.allegro_offer_id);
  const { error } = await admin.from('drafts').delete().eq('id', draftId);
  return error ? { ok: false, error: 'Nie udało się usunąć szkicu.' } : { ok: true };
}

// ---------- Automatyczna kolejka szkiców i szybka weryfikacja (EAN + cena) ----------

const MAX_AUTO_QUEUE_BATCH = 30;

const CreateQueuedDraftsInput = z.object({
  accountId: z.uuid(),
  urls: z.array(z.string().max(2000)).min(1).max(100),
  /** Warianty: pomija linki, które mają już szkic na tym koncie. */
  skipExisting: z.boolean().optional(),
});

export async function createQueuedDrafts(input: {
  accountId: string;
  urls: string[];
  skipExisting?: boolean;
}): Promise<{ ok: true; items: { draftId: string; url: string; asin: string }[]; skipped: string[] } | { ok: false; error: string }> {
  try {
    const parsedInput = CreateQueuedDraftsInput.parse(input);
    await requireSession({ accountId: parsedInput.accountId });

    const { valid, invalid } = parseBatchAmazonUrls(parsedInput.urls.join('\n'));
    const sb = await supabaseServer();
    let candidates = valid;
    const existing: string[] = [];
    if (parsedInput.skipExisting) {
      const { data: have } = await sb.from('drafts').select('amazon_url')
        .eq('allegro_account_id', parsedInput.accountId).in('amazon_url', valid.map((v) => v.url));
      const taken = new Set((have ?? []).map((h) => h.amazon_url));
      candidates = valid.filter((v) => !taken.has(v.url));
      existing.push(...valid.filter((v) => taken.has(v.url)).map((v) => v.url));
      if (!candidates.length) return { ok: true, items: [], skipped: existing };
    }
    const toCreate = candidates.slice(0, MAX_AUTO_QUEUE_BATCH);
    const overflow = candidates.slice(MAX_AUTO_QUEUE_BATCH).map((v) => v.url);
    const skipped = [...invalid, ...overflow, ...existing];

    if (!toCreate.length) {
      return { ok: false, error: 'Brak poprawnych linków Amazon do dodania do kolejki.' };
    }

    const rows = toCreate.map((item) => ({
      allegro_account_id: parsedInput.accountId,
      status: 'DRAFT' as const,
      amazon_url: item.url,
      source_data: { autoQueue: { state: 'queued', step: 'Oczekuje w kolejce', updatedAt: new Date().toISOString(), ...(parsedInput.skipExisting ? { variant: true } : {}) } },
    }));

    const { data: inserted, error } = await sb.from('drafts').insert(rows).select('id, amazon_url');
    if (error || !inserted?.length) {
      return { ok: false, error: 'Nie udało się utworzyć szkiców w kolejce.' };
    }

    const items = toCreate.map((item, idx) => ({
      draftId: inserted[idx]?.id ?? '',
      url: item.url,
      asin: item.asin,
    })).filter((it) => !!it.draftId);

    revalidatePath('/drafts');
    return { ok: true, items, skipped };
  } catch (e) {
    if (e instanceof z.ZodError) return { ok: false, error: 'Nieprawidłowe dane kolejki.' };
    return { ok: false, error: message(e) };
  }
}

const ClaimInput = z.object({ draftId: z.uuid(), manual: z.boolean().default(false) });

/**
 * Rezerwuje szkic dla jednej karty przeglądarki przed rozpoczęciem pracy. Zapis przechodzi tylko wtedy, gdy stan kolejki
 * nie zmienił się od odczytu, więc z dwóch kart (lub komputerów) pracę zaczyna jedna. Samoczynne wznowienie nie rusza
 * szkicu, który ma już opis albo inny status: ktoś mógł go dokończyć ręcznie.
 */
export async function claimQueuedDraft(input: z.input<typeof ClaimInput>): Promise<boolean> {
  const { draftId, manual } = ClaimInput.parse(input);
  await requireSession();
  const sb = await supabaseServer();
  const { data: draft } = await sb.from('drafts').select('allegro_account_id, status, source_data, has_content:content->title').eq('id', draftId).maybeSingle();
  if (!draft) return false;
  await requireSession({ accountId: draft.allegro_account_id });
  const aq = parseAutoQueue(draft.source_data);
  const now = Date.now();
  if (!aq) return false;
  if (manual ? aq.state === 'running' && now - Date.parse(aq.updatedAt ?? '') < QUEUE_STALE_MS : draft.status !== 'DRAFT' || draft.has_content != null || !canResume(aq, now)) return false;
  let q = sb.from('drafts').update({
    source_data: { ...(draft.source_data as Record<string, unknown>), autoQueue: { ...aq, state: 'running', step: '1/5 Pobieranie z Amazon…', error: null, updatedAt: new Date(now).toISOString() } },
  }).eq('id', draftId).eq('source_data->autoQueue->>state', aq.state);
  q = aq.updatedAt ? q.eq('source_data->autoQueue->>updatedAt', aq.updatedAt) : q.is('source_data->autoQueue->>updatedAt', null);
  const { data: claimed } = await q.select('id');
  return !!claimed?.length;
}

const UpdateAutoQueueStageInput = z.object({
  draftId: z.uuid(),
  state: z.enum(['queued', 'running', 'ready', 'error']),
  step: z.string().max(200),
  error: z.string().max(500).nullish(),
  // Dane zebrane do tej pory: zostają w szkicu, gdy kolejny krok się nie uda. Uzupełniają tylko puste pola.
  collected: z.object({
    sourceData: z.record(z.string(), z.unknown()).optional(),
    title: z.string().max(200).optional(),
    purchaseGross: z.number().nonnegative().max(1_000_000).nullish(),
    purchaseReadAt: z.iso.datetime({ offset: true }).nullish(),
    category: z.object({ id: z.string().regex(/^\d{1,12}$/), name: z.string().max(300), path: z.string().max(1000) }).optional(),
  }).optional(),
});
export type AutoQueueCollected = z.input<typeof UpdateAutoQueueStageInput>['collected'];

export async function updateAutoQueueStage(input: z.input<typeof UpdateAutoQueueStageInput>): Promise<void> {
  const parsed = UpdateAutoQueueStageInput.parse(input);
  await requireSession();
  const sb = await supabaseServer();
  const { data: draft } = await sb
    .from('drafts')
    .select('allegro_account_id, source_data, title, category_id, parameters, purchase_gross')
    .eq('id', parsed.draftId)
    .maybeSingle();
  if (!draft) return;
  await requireSession({ accountId: draft.allegro_account_id });

  const prevSource = draft.source_data && typeof draft.source_data === 'object' && !Array.isArray(draft.source_data)
    ? (draft.source_data as Record<string, unknown>)
    : {};
  const c = parsed.collected;
  const nextSource: Record<string, unknown> = {
    ...fillEmpty(prevSource, c?.sourceData ?? {}),
    autoQueue: {
      state: parsed.state,
      step: parsed.step,
      error: parsed.error ?? null,
      updatedAt: new Date().toISOString(),
      ...(parseAutoQueue(prevSource)?.variant ? { variant: true } : {}),
    },
  };

  const patch: Record<string, unknown> = { source_data: nextSource };
  if (c?.title && !draft.title) patch.title = c.title;
  if (c?.purchaseGross != null && draft.purchase_gross == null) {
    Object.assign(patch, { purchase_gross: c.purchaseGross, purchase_currency: 'PLN', purchase_read_at: c.purchaseReadAt ?? null });
  }
  if (c?.category && !draft.category_id) {
    const defs = await categoryParameters(draft.allegro_account_id, c.category.id).catch(() => []);
    Object.assign(patch, {
      category_id: c.category.id, category_name: c.category.name, category_path: c.category.path, category_confirmed: true,
      parameters: autoMatchParameters(defs, { specs: nextSource.specs as ProductFacts['specs'] }, (draft.parameters ?? []) as ParamValue[]),
    });
  }
  await sb.from('drafts').update(patch).eq('id', parsed.draftId);
}

const QuickFieldsInput = z.object({
  draftId: z.uuid(),
  ean: z.string().max(64).nullish(),
  priceGross: z.number().positive().max(1_000_000).nullish(),
  purchaseGross: z.number().positive().max(1_000_000).optional(),
  parameters: z.array(z.object({ id: z.string().max(40), value: z.string().max(1000) })).max(100).optional(),
  category: z.object({ id: z.string().regex(/^\d{1,12}$/), name: z.string().max(300), path: z.string().max(1000) }).optional(),
  content: OfferContentSchema.optional(),
});

const EDITABLE_STATUSES = new Set(['DRAFT', 'PENDING_APPROVAL', 'NEEDS_FIX', 'ERROR']);

/** Zapisuje z szybkiej weryfikacji tylko podane pola; reszta szkicu zostaje bez zmian. */
export async function setDraftQuickFields(input: z.input<typeof QuickFieldsInput>): Promise<
  | {
      ok: true;
      status: string;
      updatedAt: string;
      priceGross: number | null;
      ean: string;
      parameters: ParamValue[];
      marginPct: number | null;
      meetsThreshold: boolean | null;
      requiredMarginPct: number | null;
      /** Powód, dla którego Allegro odrzuciłoby szkic z tym kodem EAN i parametrami, albo null. */
      blocker: string | null;
    }
  | { ok: false; error: string }
> {
  try {
    const parsed = QuickFieldsInput.parse(input);
    await requireSession();
    const sb = await supabaseServer();
    const { data: draft } = await sb
      .from('drafts')
      .select('id, allegro_account_id, status, title, content, category_id, category_confirmed, parameters, price_gross, purchase_gross, calculation, source_data, updated_at')
      .eq('id', parsed.draftId)
      .maybeSingle();
    if (!draft) return { ok: false, error: 'Nie znaleziono szkicu' };
    await requireSession({ accountId: draft.allegro_account_id });

    if (!EDITABLE_STATUSES.has(draft.status)) {
      return { ok: false, error: 'Szkic został już zaakceptowany i nie można go edytować' };
    }

    const categoryId: string | null = parsed.category?.id ?? draft.category_id;
    const defs = categoryId ? await categoryParameters(draft.allegro_account_id, categoryId) : [];
    let nextParams = (Array.isArray(draft.parameters) ? draft.parameters : []) as ParamValue[];
    let nextEan = extractEanFromParams(nextParams, defs);

    const patch: Record<string, unknown> = {};
    let blocker: string | null = null;
    const source = (draft.source_data ?? {}) as Record<string, unknown>;
    let missingParams = source.missingParams as string[] | undefined;

    if (parsed.category) {
      Object.assign(patch, { category_id: parsed.category.id, category_name: parsed.category.name, category_path: parsed.category.path, category_confirmed: true });
    }
    if (parsed.content) Object.assign(patch, { content: parsed.content, title: parsed.content.title });
    if (parsed.purchaseGross) Object.assign(patch, { purchase_gross: parsed.purchaseGross, purchase_currency: 'PLN' });

    if (parsed.parameters?.length) {
      const applied = applyParamInputs(nextParams, defs, parsed.parameters);
      const bad = Object.entries(applied.errors)[0];
      if (bad) return { ok: false, error: `${defs.find((d) => d.id === bad[0])?.name ?? 'Parametr'}: ${bad[1]}` };
      nextParams = applied.parameters;
    }
    if (parsed.ean !== undefined) {
      const applied = applyEanToParameters(nextParams, defs, parsed.ean ?? '');
      if (!applied.ok) return { ok: false, error: applied.error };
      nextParams = applied.parameters;
      nextEan = applied.ean;
    }
    if (parsed.ean !== undefined || parsed.parameters?.length || parsed.category) {
      nextParams = enforceFixedParameters(defs, nextParams);
      patch.parameters = nextParams;
      if (defs.length) {
        const checks = await draftChecks(draft.allegro_account_id, categoryId, defs, nextParams);
        patch.source_data = { ...source, ...checks };
        missingParams = checks.missingParams;
        blocker = checks.eanConflict ? eanConflictText(checks.eanConflict) : checks.missingParams.length ? `Uzupełnij wymagane parametry: ${checks.missingParams.join(', ')}.` : null;
      }
    }

    const prevPrice = draft.price_gross != null ? Number(draft.price_gross) : null;
    const nextPrice = parsed.priceGross !== undefined ? parsed.priceGross : prevPrice;
    const priceChanged = parsed.priceGross !== undefined && nextPrice !== prevPrice;
    const purchaseGross = parsed.purchaseGross ?? (draft.purchase_gross != null ? Number(draft.purchase_gross) : null);

    let nextCalc = (draft.calculation as CalculationSnapshot | null) ?? null;
    if (priceChanged) patch.price_gross = nextPrice;
    if (priceChanged || parsed.purchaseGross || parsed.category) {
      if (nextPrice != null && purchaseGross != null && categoryId) {
        nextCalc = await calculationSnapshot(draft.allegro_account_id, categoryId, nextPrice, purchaseGross);
      } else if (nextPrice == null) {
        nextCalc = null;
      }
      patch.calculation = nextCalc;
    }

    let updatedAt: string = draft.updated_at;
    let status: string = draft.status;
    const content = (parsed.content ?? draft.content) as OfferContent | null;
    const queue = parseAutoQueue(source)?.state;
    const complete = !!content && !validateOfferContent(content, { brand: typeof source.brand === 'string' ? source.brand : null }).length
      && !!(parsed.category || draft.category_confirmed) && !!nextCalc && !missingParams?.length && !blocker && queue !== 'queued' && queue !== 'running';
    // Poprawiony szkic po błędzie lub zwrocie wraca do decyzji (baza nie przyjmuje zapisu z dawnym statusem), a roboczy trafia tam, gdy ma komplet danych.
    const fixed = (draft.status === 'ERROR' || draft.status === 'NEEDS_FIX') && Object.keys(patch).length > 0;
    if (fixed || (draft.status === 'DRAFT' && complete)) {
      status = 'PENDING_APPROVAL';
      Object.assign(patch, { status, last_error: null });
    }
    if (Object.keys(patch).length > 0) {
      const { data: updated, error } = await sb
        .from('drafts')
        .update(patch)
        .eq('id', draft.id)
        .select('updated_at')
        .single();
      if (error || !updated) {
        return { ok: false, error: error?.message.includes('po akceptacji') ? 'Szkic został już zaakceptowany i nie można go edytować' : 'Nie udało się zapisać zmian szkicu' };
      }
      updatedAt = updated.updated_at;
      revalidatePath('/drafts');
    }

    return {
      ok: true,
      status,
      updatedAt,
      priceGross: nextPrice,
      ean: nextEan,
      parameters: nextParams,
      marginPct: nextCalc?.result?.marginPct ?? null,
      meetsThreshold: nextCalc?.meetsThreshold ?? null,
      requiredMarginPct: nextCalc?.requiredMarginPct ?? null,
      blocker,
    };
  } catch (e) {
    if (e instanceof z.ZodError) return { ok: false, error: 'Sprawdź podane wartości (cena musi być dodatnia, kod EAN poprawny).' };
    return { ok: false, error: message(e) };
  }
}

/** Czy EAN jest już zajęty w katalogu Allegro (konto szkicu). Tylko odczyt z Allegro. */
export async function eanInCatalog(input: { draftId: string; ean: string }): Promise<
  { ok: true; products: CatalogProduct[]; conflict: boolean } | { ok: false; error: string }
> {
  try {
    const ean = normalizeGtin(input.ean);
    if (!isValidGtin(ean)) return { ok: true, products: [], conflict: false };
    await requireSession();
    const sb = await supabaseServer();
    const { data: draft } = await sb.from('drafts').select('allegro_account_id, category_id').eq('id', input.draftId).maybeSingle();
    if (!draft) return { ok: false, error: 'Nie znaleziono szkicu' };
    await requireSession({ accountId: draft.allegro_account_id });
    const products = await productsByGtin(draft.allegro_account_id, ean);
    return { ok: true, products, conflict: !!draft.category_id && !!findEanConflict(products, ean, draft.category_id) };
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}

const SaveDeliveryInput = z.object({
  draftId: z.uuid(),
  deliveryText: z.string().max(300).nullable(),
  error: z.string().max(500).nullish(),
});

/** Zapisuje termin dostawy odczytany przez wtyczkę z amazon.pl i (dla oferty z Wystawiarki) ustawia czas wysyłki w Allegro. */
export async function saveAmazonDelivery(input: { draftId: string; deliveryText: string | null; error?: string | null }) {
  try {
    const parsed = SaveDeliveryInput.parse(input);
    await requireSession();
    const sb = await supabaseServer();
    const { data: draft } = await sb.from('drafts').select('allegro_account_id').eq('id', parsed.draftId).maybeSingle();
    if (!draft) return { ok: false as const, error: 'Nie znaleziono szkicu' };
    await requireSession({ accountId: draft.allegro_account_id });
    return await recordDelivery(parsed.draftId, parsed);
  } catch (e) {
    return { ok: false as const, error: message(e) };
  }
}

/**
 * Szkice bez oferty (z ostatnich 30 dni) z linkiem amazon.pl do sprawdzenia terminu dostawy,
 * najdawniej sprawdzane najpierw. Wybrane od razu oznacza jako sprawdzane, żeby inne karty ich nie dublowały.
 */
export async function dueDeliveryChecks(limit = 5): Promise<{ draftId: string; url: string }[]> {
  await requireSession();
  const sb = await supabaseServer();
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const { data: drafts } = await sb.from('drafts').select('id, allegro_account_id, amazon_url')
    .like('amazon_url', 'https://www.amazon.pl/%')
    .is('allegro_offer_id', null).gte('updated_at', since)
    .limit(1000);
  if (!drafts?.length) return [];
  const { data: checks } = await sb.from('draft_delivery').select('draft_id, checked_at').in('draft_id', drafts.map((d) => d.id));
  const checkedAt = new Map((checks ?? []).map((c) => [c.draft_id, c.checked_at ? Date.parse(c.checked_at) : 0]));
  const cutoff = Date.now() - DELIVERY_REFRESH_HOURS * 3_600_000;
  // shortcut: 1000 szkiców na zapytanie; przy większej liczbie przenieść wybór do funkcji SQL.
  const due = drafts.filter((d) => (checkedAt.get(d.id) ?? 0) < cutoff)
    .sort((a, b) => (checkedAt.get(a.id) ?? 0) - (checkedAt.get(b.id) ?? 0));
  if (!due.length) return [];
  const mine = await claimChecks('draft_delivery', 'draft_id', due, new Set(checkedAt.keys()), new Date(cutoff).toISOString(), Math.min(Math.max(limit, 1), 20));
  return due.filter((d) => mine.has(d.id)).map((d) => ({ draftId: d.id, url: d.amazon_url! }));
}

/**
 * Oferty z linkiem amazon.pl (także z archiwum, dopóki są w Allegro) do odczytu ceny i terminu dostawy (z Wystawiarki i stare z dopisanym linkiem), najdawniej sprawdzane najpierw.
 * Każda najwyżej co DELIVERY_REFRESH_HOURS godzin, czyli około 12 razy na dobę. Wybrane od razu oznacza jako sprawdzane.
 */
export async function dueOfferAmazonChecks(limit = 5, opts: { accountId?: string; force?: boolean } = {}): Promise<{ offerId: string; url: string }[]> {
  await requireSession(opts.accountId ? { accountId: opts.accountId } : {});
  const sb = await supabaseServer();
  // shortcut: 1000 ofert z linkiem na zapytanie; przy większej liczbie przenieść wybór do funkcji SQL z blokadą.
  const { data: offers } = await sb.from('offers').select('id, allegro_account_id, amazon_url')
    .not('amazon_url', 'is', null).neq('status', 'DELETED')
    .match(opts.accountId ? { allegro_account_id: opts.accountId } : {}).limit(1000);
  if (!offers?.length) return [];
  const { data: checks } = await sb.from('offer_amazon').select('offer_id, checked_at').in('offer_id', offers.map((o) => o.id));
  const checkedAt = new Map((checks ?? []).map((c) => [c.offer_id, c.checked_at ? Date.parse(c.checked_at) : 0]));
  // force: ręczne „Odśwież ceny i dostawy Amazon” — wszystkie oferty konta z linkiem, bez czekania 2 h.
  const cutoff = opts.force ? Infinity : Date.now() - DELIVERY_REFRESH_HOURS * 3_600_000;
  const due = offers.filter((o) => (checkedAt.get(o.id) ?? 0) < cutoff)
    .sort((a, b) => (checkedAt.get(a.id) ?? 0) - (checkedAt.get(b.id) ?? 0));
  if (!due.length) return [];
  const mine = await claimChecks('offer_amazon', 'offer_id', due, new Set(checkedAt.keys()), opts.force ? null : new Date(cutoff).toISOString(),
    Math.min(Math.max(limit, 1), opts.force ? 200 : 20));
  return due.filter((o) => mine.has(o.id)).map((o) => ({ offerId: o.id, url: o.amazon_url! }));
}

const SaveOfferAmazonInput = z.object({ offerId: z.uuid(), product: z.unknown().optional(), error: z.string().max(500).nullish() });

/** Zapis odczytu karty amazon.pl przez wtyczkę dla oferty (cena, termin dostawy, marża). W Allegro zmienia się tylko czas wysyłki. */
export async function saveOfferAmazonRead(input: z.input<typeof SaveOfferAmazonInput>) {
  try {
    const parsed = SaveOfferAmazonInput.parse(input);
    await requireSession();
    const sb = await supabaseServer();
    const { data: offer } = await sb.from('offers').select('id, allegro_account_id, amazon_url').eq('id', parsed.offerId).maybeSingle();
    if (!offer) return { ok: false as const, error: 'Nie znaleziono oferty' };
    await requireSession({ accountId: offer.allegro_account_id });
    const source = offer.amazon_url ? normalizeSourceUrl(offer.amazon_url) : null;
    if (!source) return { ok: false as const, error: 'Oferta nie ma poprawnego linku do produktu' };
    if (parsed.error || parsed.product === undefined) {
      return await recordOfferAmazon(offer.id, { price: null, currency: null, error: parsed.error ?? `Błąd odczytu ${source.shop}` });
    }
    const raw = ExtensionAmazonPayloadSchema.safeParse(parsed.product);
    if (!raw.success) return await recordOfferAmazon(offer.id, { price: null, currency: null, error: 'Wtyczka zwróciła niepełne dane karty' });
    if (!source.amazon) {
      // Inny sklep: brak ceny bez napisu o niedostępności to błąd odczytu strony, nie znak, że produktu nie ma.
      const priced = raw.data.priceText ? parsePrice(raw.data.priceText) : null;
      const unavailable = isUnavailable(raw.data.availabilityText);
      if (!priced && !unavailable) return await recordOfferAmazon(offer.id, { price: null, currency: null, error: `Nie odczytano ceny ze strony ${source.shop}. Otwórz link i sprawdź, czy produkt jest w sprzedaży.` });
      return await recordOfferAmazon(offer.id, { price: priced?.price ?? null, currency: priced?.currency ?? null, deliveryText: raw.data.deliveryText ?? null, unavailable });
    }
    const p = normalizeExtensionProduct(raw.data, normalizeAmazonUrl(source.url)!);
    return await recordOfferAmazon(offer.id, { price: p.price, currency: p.currency, deliveryText: p.deliveryText, unavailable: unavailableOnCard(p.price, raw.data.availabilityText) });
  } catch (e) {
    return { ok: false as const, error: message(e) };
  }
}
