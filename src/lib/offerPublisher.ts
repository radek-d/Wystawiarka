import 'server-only';
// Utworzenie nieaktywnej oferty w Allegro na podstawie zaakceptowanego szkicu (D9: publikacja to osobny krok).
// Operacja ma stały klucz idempotencji (szkic + akceptacja); przy niepewnym wyniku najpierw uzgadniamy stan z Allegro.
import { allegro, AllegroError, categoryParameters, uploadImage } from '@/lib/allegroClient';
import { toAllegroParameters, type ParamValue } from '@/lib/allegroParams';
import { buildAllegroDescription, type OfferContent } from '@/lib/offerContent';
import { HttpError, supabaseAdmin } from '@/lib/supabase';

type Admin = ReturnType<typeof supabaseAdmin>;
type Draft = {
  id: string; allegro_account_id: string; status: string; title: string; content: OfferContent; category_id: string;
  parameters: ParamValue[]; price_gross: number; stock: number; image_set_version: number; updated_at: string;
  amazon_source_id: string | null; amazon_url: string | null;
};
type Operation = { id: string; status: string; allegro_offer_id: string | null; attempts: number; response: unknown };

const REQUIRED_DEFAULTS = ['shipping_rates', 'handling_time', 'return_policy', 'implied_warranty', 'responsible_person', 'responsible_producer'] as const;
const DEFAULT_LABEL: Record<string, string> = {
  shipping_rates: 'cennik dostawy', handling_time: 'czas wysyłki', return_policy: 'warunki zwrotu', implied_warranty: 'rękojmia',
  responsible_person: 'osoba odpowiedzialna', responsible_producer: 'producent odpowiedzialny',
};

async function failDraft(admin: Admin, draftId: string, op: Operation | null, status: 'ERROR' | 'UNCERTAIN', message: string, details?: unknown) {
  await admin.from('drafts').update({ status, last_error: message }).eq('id', draftId);
  if (op) await admin.from('allegro_operations').update({ status: status === 'ERROR' ? 'failed' : 'uncertain', error: message, response: details ?? null, updated_at: new Date().toISOString() }).eq('id', op.id);
  await admin.from('diagnostic_events').insert({ module: 'allegro_publish', code: status, message, ref: { draft_id: draftId, operation_id: op?.id ?? null } });
}

async function markCreated(admin: Admin, d: Draft, op: Operation, offerId: string, allegroStatus: string | null) {
  await admin.from('allegro_operations').update({ status: 'confirmed', allegro_offer_id: offerId, error: null, updated_at: new Date().toISOString() }).eq('id', op.id);
  await admin.from('offers').upsert({
    allegro_account_id: d.allegro_account_id, allegro_offer_id: offerId, draft_id: d.id, amazon_source_id: d.amazon_source_id,
    amazon_url: d.amazon_url, title: d.title, status: allegroStatus ?? 'INACTIVE', price_gross: d.price_gross, category_id: d.category_id,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'allegro_account_id,allegro_offer_id' });
  await admin.from('drafts').update({ status: 'CREATED_INACTIVE', allegro_offer_id: offerId, last_error: null }).eq('id', d.id);
  await admin.from('work_events').insert({ allegro_account_id: d.allegro_account_id, draft_id: d.id, kind: 'offer_created' });
}

/** Szuka oferty utworzonej wcześniej z tego szkicu (pole external.id). */
async function findExisting(d: Draft): Promise<{ id: string; status: string | null } | null> {
  const { data } = await allegro<{ offers: { id: string; publication?: { status?: string } }[] }>(d.allegro_account_id, '/sale/offers',
    { query: { 'external.id': d.id, limit: '1' } });
  const o = data.offers?.[0];
  return o ? { id: o.id, status: o.publication?.status ?? null } : null;
}

async function buildRequest(admin: Admin, d: Draft) {
  const { data: defaults } = await admin.from('seller_defaults').select('key, value_id').eq('allegro_account_id', d.allegro_account_id);
  const def = Object.fromEntries((defaults ?? []).map((x) => [x.key, x.value_id]));
  const missing = REQUIRED_DEFAULTS.filter((k) => !def[k]);
  if (missing.length) throw new HttpError(409, `Uzupełnij ustawienia konta: ${missing.map((k) => DEFAULT_LABEL[k]).join(', ')}`, 'DEFAULTS_MISSING');

  const { data: imgs } = await admin.from('draft_images').select('storage_path').eq('draft_id', d.id).order('position');
  if (!imgs?.length) throw new HttpError(409, 'Szkic nie ma zdjęć', 'NO_IMAGES');
  const urls: string[] = [];
  for (const img of imgs.slice(0, 16)) {
    const file = await admin.storage.from('product-images').download(img.storage_path);
    if (file.error) throw new HttpError(503, 'Magazyn zdjęć jest niedostępny', 'STORAGE');
    urls.push(await uploadImage(d.allegro_account_id, new Uint8Array(await file.data.arrayBuffer())));
  }

  const defs = await categoryParameters(d.allegro_account_id, d.category_id);
  const describes = new Set(defs.filter((p) => p.options?.describesProduct).map((p) => p.id));
  const known = new Set(defs.map((p) => p.id));
  const params = d.parameters.filter((p) => known.has(p.id));
  const productParams = toAllegroParameters(params.filter((p) => describes.has(p.id)));
  const offerParams = toAllegroParameters(params.filter((p) => !describes.has(p.id)));

  return {
    name: d.title,
    external: { id: d.id },
    productSet: [{
      product: { name: d.title, category: { id: d.category_id }, parameters: productParams, images: urls },
      quantity: { value: 1 },
      responsiblePerson: { id: def.responsible_person },
      responsibleProducer: { type: 'ID', id: def.responsible_producer },
      // shortcut: informacja o bezpieczeństwie jako „brak”; dane GPSR z ustawień konta dodamy w etapie ustawień domyślnych.
      safetyInformation: { type: 'NO_SAFETY_INFORMATION' },
    }],
    category: { id: d.category_id },
    parameters: offerParams,
    sellingMode: { format: 'BUY_NOW', price: { amount: Number(d.price_gross).toFixed(2), currency: 'PLN' } },
    stock: { available: d.stock || 1, unit: 'UNIT' },
    publication: { status: 'INACTIVE' },
    delivery: { shippingRates: { id: def.shipping_rates }, handlingTime: def.handling_time },
    afterSalesServices: {
      returnPolicy: { id: def.return_policy }, impliedWarranty: { id: def.implied_warranty },
      ...(def.warranty ? { warranty: { id: def.warranty } } : {}),
    },
    images: urls,
    description: buildAllegroDescription(d.content, urls.slice(0, 4).concat(Array(4).fill(null)).slice(0, 4)),
    language: 'pl-PL',
  };
}

export type CreateResult = { draftId: string; status: string; offerId?: string; error?: string };

/**
 * Tworzy nieaktywną ofertę dla zaakceptowanego szkicu. Wywołanie wyłącznie po approve_draft:
 * sprawdza, że szkic wciąż odpowiada zakresowi akceptacji (cena, wersja zdjęć, czas zmiany).
 */
export async function createOfferFromDraft(draftId: string): Promise<CreateResult> {
  const admin = supabaseAdmin();
  const { data: d } = await admin.from('drafts').select('*').eq('id', draftId).single<Draft>();
  if (!d) throw new HttpError(404, 'Nie znaleziono szkicu');
  if (!['APPROVED', 'UNCERTAIN', 'CREATING'].includes(d.status)) throw new HttpError(409, `Szkic nie czeka na utworzenie w Allegro (status ${d.status})`);

  const { data: approval } = await admin.from('approvals').select('id, scope').eq('subject_type', 'draft_create').eq('subject_id', d.id)
    .order('approved_at', { ascending: false }).limit(1).single();
  const scope = approval?.scope as { price_gross: number; image_set_version: number } | undefined;
  if (!approval || !scope || Number(scope.price_gross) !== Number(d.price_gross) || scope.image_set_version !== d.image_set_version) {
    await failDraft(admin, d.id, null, 'ERROR', 'Szkic zmienił się po akceptacji — wymagana ponowna akceptacja');
    return { draftId, status: 'ERROR', error: 'Szkic zmienił się po akceptacji' };
  }

  const key = `create_offer:${d.id}:${approval.id}`;
  await admin.from('allegro_operations').upsert({
    approval_id: approval.id, allegro_account_id: d.allegro_account_id, draft_id: d.id, kind: 'create_offer', idempotency_key: key,
  }, { onConflict: 'idempotency_key', ignoreDuplicates: true });
  const { data: op } = await admin.from('allegro_operations').select('id, status, allegro_offer_id, attempts, response').eq('idempotency_key', key).single<Operation>();
  if (!op) throw new Error('allegro_operations: brak operacji');
  if (op.status === 'confirmed' && op.allegro_offer_id) return { draftId, status: 'CREATED_INACTIVE', offerId: op.allegro_offer_id };

  // Po przerwanym lub niepewnym wywołaniu najpierw sprawdzamy, czy oferta już powstała.
  if (op.attempts > 0) {
    try {
      const existing = await findExisting(d);
      if (existing) { await markCreated(admin, d, op, existing.id, existing.status); return { draftId, status: 'CREATED_INACTIVE', offerId: existing.id }; }
    } catch (e) {
      const msg = e instanceof HttpError ? e.message : 'Nie udało się sprawdzić stanu w Allegro';
      await failDraft(admin, d.id, op, 'UNCERTAIN', `${msg}. Ponów sprawdzenie później.`);
      return { draftId, status: 'UNCERTAIN', error: msg };
    }
  }

  await admin.from('drafts').update({ status: 'CREATING', last_error: null }).eq('id', d.id);
  await admin.from('allegro_operations').update({ status: 'sent', attempts: op.attempts + 1, updated_at: new Date().toISOString() }).eq('id', op.id);

  let body;
  try {
    body = await buildRequest(admin, d);
  } catch (e) {
    const msg = e instanceof HttpError ? e.message : 'Nie udało się przygotować oferty';
    await failDraft(admin, d.id, op, 'ERROR', msg);
    return { draftId, status: 'ERROR', error: msg };
  }
  await admin.from('allegro_operations').update({ request: { ...body, description: '[opis]' } }).eq('id', op.id);

  try {
    const res = await allegro<{ id: string; publication?: { status?: string } }>(d.allegro_account_id, '/sale/product-offers', { method: 'POST', body });
    const offerId = res.data?.id ?? res.headers.get('location')?.match(/product-offers\/([^/]+)/)?.[1];
    if (!offerId) throw new AllegroError(502, 'Allegro nie zwróciło numeru oferty', 'NO_OFFER_ID');
    if (res.status === 202) {
      // Walidacja asynchroniczna: numer już nadany, potwierdzenie przy kolejnym sprawdzeniu stanu.
      await admin.from('allegro_operations').update({ allegro_offer_id: offerId, response: { status: 202, location: res.headers.get('location') } }).eq('id', op.id);
      await admin.from('drafts').update({ allegro_offer_id: offerId }).eq('id', d.id);
      return { draftId, status: 'CREATING', offerId };
    }
    await markCreated(admin, d, op, offerId, res.data?.publication?.status ?? null);
    return { draftId, status: 'CREATED_INACTIVE', offerId };
  } catch (e) {
    if (e instanceof AllegroError && e.status < 500 && e.code !== 'NETWORK') {
      await failDraft(admin, d.id, op, 'ERROR', e.message, e.details);
      return { draftId, status: 'ERROR', error: e.message };
    }
    const msg = e instanceof HttpError ? e.message : 'Brak potwierdzenia z Allegro';
    await failDraft(admin, d.id, op, 'UNCERTAIN', `${msg}. Stan zostanie uzgodniony z Allegro przed ponowieniem.`);
    return { draftId, status: 'UNCERTAIN', error: msg };
  }
}

/** Sprawdza wynik asynchronicznego utworzenia (202) i potwierdza ofertę, gdy Allegro zakończyło walidację. */
export async function confirmPendingCreate(draftId: string): Promise<CreateResult> {
  const admin = supabaseAdmin();
  const { data: d } = await admin.from('drafts').select('*').eq('id', draftId).single<Draft & { allegro_offer_id: string | null }>();
  if (!d) throw new HttpError(404, 'Nie znaleziono szkicu');
  if (d.status === 'UNCERTAIN') return createOfferFromDraft(draftId);
  if (d.status !== 'CREATING' || !d.allegro_offer_id) return { draftId, status: d.status };
  const { data: op } = await admin.from('allegro_operations').select('id, status, allegro_offer_id, attempts, response')
    .eq('draft_id', d.id).eq('kind', 'create_offer').order('created_at', { ascending: false }).limit(1).single<Operation>();
  if (!op) return { draftId, status: d.status };
  const location = (op.response as { location?: string } | null)?.location;
  if (location) {
    const path = new URL(location).pathname;
    const r = await allegro<unknown>(d.allegro_account_id, path).catch((e) => e as AllegroError);
    if (r instanceof AllegroError) {
      if (r.status === 404 || r.status === 409) return { draftId, status: 'CREATING' };
      await failDraft(admin, d.id, op, 'ERROR', r.message, r.details);
      return { draftId, status: 'ERROR', error: r.message };
    }
    if (r.status === 202) return { draftId, status: 'CREATING' };
  }
  const { data: offer } = await allegro<{ id: string; publication?: { status?: string } }>(d.allegro_account_id, `/sale/product-offers/${d.allegro_offer_id}`);
  await markCreated(admin, d, op, offer.id, offer.publication?.status ?? null);
  return { draftId, status: 'CREATED_INACTIVE', offerId: offer.id };
}
