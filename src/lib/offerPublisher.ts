import 'server-only';
// Utworzenie oferty w Allegro na podstawie zaakceptowanego szkicu i od razu jej wystawienie (D31 zastępuje D9).
// Operacja ma stały klucz idempotencji (szkic + akceptacja); przy niepewnym wyniku najpierw uzgadniamy stan z Allegro.
import { randomUUID } from 'node:crypto';
import { allegro, AllegroError, categoryParameters, commissionPreview, hosts, uploadImage, type AllegroAccountRow } from '@/lib/allegroClient';
import { enforceFixedParameters, extractEanFromParams, toAllegroParameters, type ParamValue } from '@/lib/allegroParams';
import { draftChecks } from '@/lib/draftChecks';
import { catalogErrorText, eanConflictText, matchedProductId, matchKind, matchText, type MatchedProduct } from '@/lib/eanCatalog';
import { buildAllegroDescription, validateOfferContent, type OfferContent } from '@/lib/offerContent';
import { calculate, DEFAULT_THRESHOLDS, formatPct, meetsThreshold, MIN_PROFIT_NET, requiredMargin, type MarginThreshold } from '@/lib/pricingCalculator';
import type { CalculationSnapshot } from '@/lib/pricingServer';
import { freshHandlingTime } from '@/lib/deliverySync';
import { logDiagnostic, resolvePublishDiagnostics } from '@/lib/diagnosticsServer';
import { HttpError, supabaseAdmin } from '@/lib/supabase';

type Admin = ReturnType<typeof supabaseAdmin>;
type Draft = {
  id: string; allegro_account_id: string; status: string; title: string; content: OfferContent; category_id: string;
  parameters: ParamValue[]; price_gross: number; stock: number; image_set_version: number; updated_at: string;
  amazon_source_id: string | null; amazon_url: string | null; allegro_offer_id: string | null;
  purchase_gross: number | null; calculation: CalculationSnapshot | null; source_data: Record<string, unknown> | null;
};
type Operation = { id: string; status: string; allegro_offer_id: string | null; attempts: number; response: unknown; updated_at: string };
const OP_COLUMNS = 'id, status, allegro_offer_id, attempts, response, updated_at';
/** Operacja „sent” młodsza niż to okno może jeszcze trwać w innym wywołaniu (wysyłka zdjęć + POST). */
const IN_FLIGHT_MS = 5 * 60_000;

// Komplet ustawień konta trafia do każdej oferty (decyzja Tomka 11.12.2026): brak którejkolwiek wartości blokuje publikację.
const REQUIRED_DEFAULTS = ['shipping_rates', 'handling_time', 'return_policy', 'implied_warranty', 'warranty', 'responsible_person', 'responsible_producer',
  'invoice', 'tax_subject', 'tax_rate_cz', 'wholesale_price_list', 'additional_services', 'stock'] as const;
const DEFAULT_LABEL: Record<string, string> = {
  shipping_rates: 'cennik dostawy', handling_time: 'czas wysyłki', return_policy: 'warunki zwrotu', implied_warranty: 'rękojmia',
  responsible_person: 'osoba odpowiedzialna', responsible_producer: 'producent odpowiedzialny', warranty: 'gwarancja',
  invoice: 'opcje faktury', tax_subject: 'przedmiot oferty (VAT)', tax_rate_cz: 'stawka VAT Czechy',
  wholesale_price_list: 'cennik hurtowy', additional_services: 'usługi dodatkowe', stock: 'liczba sztuk',
};

async function failDraft(admin: Admin, draftId: string, op: Operation | null, status: 'ERROR' | 'UNCERTAIN', message: string, details?: unknown) {
  const { data: draft } = await admin.from('drafts').update({ status, last_error: message }).eq('id', draftId).select('allegro_account_id').maybeSingle();
  if (op) await admin.from('allegro_operations').update({ status: status === 'ERROR' ? 'failed' : 'uncertain', error: message, response: details ?? null, updated_at: new Date().toISOString() }).eq('id', op.id);
  await logDiagnostic({ module: 'allegro_publish', code: status, message, accountId: draft?.allegro_account_id ?? null, draftId, operationId: op?.id });
}

/** Producent i osoba odpowiedzialna z ustawień konta; informacja o bezpieczeństwie: uzgodniony tekst „x”. */
const SAFETY_TEXT = 'x';
function gpsrFields(def: Record<string, string>) {
  return {
    responsiblePerson: { id: def.responsible_person },
    responsibleProducer: { type: 'ID', id: def.responsible_producer },
    safetyInformation: { type: 'TEXT', description: SAFETY_TEXT },
  };
}

type OfferGpsr = {
  images?: string[];
  productSet?: { product: { id: string }; quantity?: unknown; responsiblePerson?: unknown; responsibleProducer?: unknown; safetyInformation?: unknown }[];
  validation?: { errors?: { userMessage?: string; message?: string }[] };
};

/**
 * Allegro potrafi pominąć dane GPSR przy tworzeniu oferty z nowym produktem. Po utworzeniu uzupełniamy brakujące pola
 * (bez nadpisywania ustawionych ręcznie) i zwracamy braki, które Allegro nadal zgłasza.
 */
async function ensureGpsr(admin: Admin, d: Draft, offerId: string): Promise<string | null> {
  try {
    const path = `/sale/product-offers/${offerId}`;
    let { data: o } = await allegro<OfferGpsr>(d.allegro_account_id, path);
    const set = o.productSet ?? [];
    if (set.some((x) => !x.responsiblePerson || !x.responsibleProducer || !x.safetyInformation)) {
      const { data: defaults } = await admin.from('seller_defaults').select('key, value_id').eq('allegro_account_id', d.allegro_account_id);
      const want = gpsrFields(Object.fromEntries((defaults ?? []).map((x) => [x.key, x.value_id])));
      // PATCH tablicy productSet zastępuje ją w całości: bez zdjęć zgłoszony (nowy) produkt traci galerię, więc wysyłamy je ponownie.
      const images = o.images ?? [];
      await allegro(d.allegro_account_id, path, { method: 'PATCH', body: { ...(images.length ? { images } : {}), productSet: set.map((x) => ({
        product: { id: x.product.id, ...(images.length ? { images } : {}) }, ...(x.quantity ? { quantity: x.quantity } : {}),
        responsiblePerson: x.responsiblePerson ?? want.responsiblePerson,
        responsibleProducer: x.responsibleProducer ?? want.responsibleProducer,
        safetyInformation: x.safetyInformation ?? want.safetyInformation,
      })) } });
      ({ data: o } = await allegro<OfferGpsr>(d.allegro_account_id, path));
    }
    const errors = (o.validation?.errors ?? []).map((e) => e.userMessage || e.message).filter(Boolean);
    return errors.length ? `Allegro zgłasza braki w ofercie: ${errors.join('; ')}` : null;
  } catch (e) {
    return `Nie udało się sprawdzić danych GPSR w Allegro: ${e instanceof Error ? e.message : 'błąd'}`;
  }
}

type Published = { status: 'ACTIVE' | 'PENDING_PUBLISH' | 'CREATED_INACTIVE'; error: string | null };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Wystawienie utworzonej oferty (D31: akceptacja szkicu = od razu aktywna oferta). Allegro aktywuje zwykle po 10–20 s;
 * czekamy do ok. 12 s, dalej szkic ma status „Aktywacja w toku”, a synchronizacja ofert dokończy go sama (trigger w bazie).
 */
async function activateOffer(accountId: string, offerId: string, current: string | null): Promise<Published> {
  if (current === 'ACTIVE') return { status: 'ACTIVE', error: null };
  if (current === 'ACTIVATING') return { status: 'PENDING_PUBLISH', error: null };
  const command = `/sale/offer-publication-commands/${randomUUID()}`;
  try {
    await allegro(accountId, command, {
      method: 'PUT', body: { offerCriteria: [{ type: 'CONTAINS_OFFERS', offers: [{ id: offerId }] }], publication: { action: 'ACTIVATE' } },
    });
  } catch (e) {
    return { status: 'CREATED_INACTIVE', error: `Oferta ${offerId} jest utworzona, ale Allegro jej nie wystawiło: ${e instanceof HttpError ? e.message : 'błąd Allegro'}. Kliknij „Wystaw w Allegro”.` };
  }
  for (let n = 0; n < 8; n++) {
    await sleep(1500);
    try {
      const { data } = await allegro<{ tasks?: { result?: string; message?: string }[] }>(accountId, `${command}/tasks`);
      const t = data.tasks?.[0];
      if (t?.result === 'FAIL') return { status: 'CREATED_INACTIVE', error: `Allegro nie wystawiło oferty ${offerId}: ${t.message || 'bez podania przyczyny'}. Kliknij „Wystaw w Allegro”, gdy poprawisz przyczynę.` };
      const { data: o } = await allegro<{ publication?: { status?: string } }>(accountId, `/sale/product-offers/${offerId}`);
      if (o.publication?.status === 'ACTIVE') return { status: 'ACTIVE', error: null };
    } catch { /* chwilowy błąd odczytu: kolejna próba */ }
  }
  return { status: 'PENDING_PUBLISH', error: null };
}

/** Produkt z katalogu Allegro (tylko odczyt): nazwa, kategoria i kody EAN, żeby ustalić, po czym Allegro połączyło ofertę. */
async function catalogProduct(accountId: string, id: string): Promise<MatchedProduct | null> {
  try {
    const { data: p } = await allegro<{ id: string; name: string; category?: { path?: { name: string }[] };
      parameters?: { id: string; name: string; values?: string[] | null }[] }>(accountId, `/sale/products/${encodeURIComponent(id)}`, { query: { language: 'pl-PL' } });
    const gtins = (p.parameters ?? []).filter((x) => x.id === '225693' || /EAN|GTIN/i.test(x.name)).flatMap((x) => x.values ?? []);
    return { id: p.id, name: p.name, category: p.category?.path?.at(-1)?.name ?? '', gtins };
  } catch {
    return null;
  }
}

/** Komunikat odmowy katalogowej: gdy Allegro podało rozpoznany produkt, sprawdzamy, czy połączyło po EAN, czy po zdjęciach. */
async function catalogMessage(accountId: string, details: unknown, ean: string) {
  const id = matchedProductId(details);
  return catalogErrorText(details, ean, id ? await catalogProduct(accountId, id) : null);
}

/** Po utworzeniu oferty zapamiętuje w szkicu, z jakim produktem i po czym Allegro ją połączyło (błąd odczytu nie przerywa wystawiania). */
async function recordCatalogMatch(admin: Admin, d: Draft, offerId: string) {
  try {
    const { data: o } = await allegro<{ productSet?: { product?: { id?: string } }[] }>(d.allegro_account_id, `/sale/product-offers/${offerId}`);
    const id = o.productSet?.[0]?.product?.id;
    const p = id ? await catalogProduct(d.allegro_account_id, id) : null;
    if (!p) return;
    const ean = extractEanFromParams(d.parameters);
    const kind = matchKind(ean, p, d.title ?? '');
    // Świeży odczyt: wcześniejszy krok mógł już dopisać do source_data wyniki sprawdzeń.
    const { data: cur } = await admin.from('drafts').select('source_data').eq('id', d.id).single();
    const src = (cur?.source_data ?? {}) as Record<string, unknown>;
    await admin.from('drafts').update({ source_data: { ...src, catalogMatch: { kind, productId: p.id, text: matchText(kind, p, ean) } } }).eq('id', d.id);
  } catch { /* tylko informacja dla pracownika */ }
}

/** Zapis wyniku wystawienia w szkicu i rejestrze. Szkic najpierw, żeby trigger na offers nie dopisał drugiego zdarzenia „published”. */
async function savePublished(admin: Admin, d: Draft, offerId: string, p: Published) {
  const { error } = await admin.from('drafts').update({ status: p.status, allegro_offer_id: offerId, last_error: p.error }).eq('id', d.id);
  if (error) throw new Error(`drafts update: ${error.message}`);
  const offerStatus = p.status === 'ACTIVE' ? 'ACTIVE' : p.status === 'PENDING_PUBLISH' ? 'ACTIVATING' : 'INACTIVE';
  await admin.from('offers').update({ status: offerStatus, updated_at: new Date().toISOString() })
    .eq('allegro_account_id', d.allegro_account_id).eq('allegro_offer_id', offerId);
  if (p.status === 'ACTIVE') await admin.from('work_events').insert({ allegro_account_id: d.allegro_account_id, draft_id: d.id, kind: 'published' });
}

/** Zapis utworzonej oferty. Operację potwierdzamy na końcu: jeśli zapis rejestru lub szkicu się nie uda, ponowienie go dokończy. */
async function markCreated(admin: Admin, d: Draft, op: Operation, offerId: string, allegroStatus: string | null): Promise<Published> {
  const { error } = await admin.from('offers').upsert({
    allegro_account_id: d.allegro_account_id, allegro_offer_id: offerId, draft_id: d.id, amazon_source_id: d.amazon_source_id,
    amazon_url: d.amazon_url, title: d.title, status: allegroStatus ?? 'INACTIVE', price_gross: d.price_gross, category_id: d.category_id,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'allegro_account_id,allegro_offer_id' });
  if (error) throw new Error(`offers upsert: ${error.message}`);
  const gpsrIssue = await ensureGpsr(admin, d, offerId);
  // Z brakami zgłaszanymi przez Allegro oferta zostaje nieaktywna: pracownik poprawia je i klika „Wystaw w Allegro”.
  const published = gpsrIssue ? { status: 'CREATED_INACTIVE' as const, error: gpsrIssue } : await activateOffer(d.allegro_account_id, offerId, allegroStatus);
  await savePublished(admin, d, offerId, published);
  await recordCatalogMatch(admin, d, offerId);
  await admin.from('allegro_operations').update({ status: 'confirmed', allegro_offer_id: offerId, error: null, updated_at: new Date().toISOString() }).eq('id', op.id);
  await admin.from('work_events').insert({ allegro_account_id: d.allegro_account_id, draft_id: d.id, kind: 'offer_created' });
  await resolvePublishDiagnostics(d.id);
  return published;
}

/** „Wystaw w Allegro” dla oferty utworzonej wcześniej jako nieaktywna oraz sprawdzenie aktywacji w toku. */
async function publishCreated(admin: Admin, d: Draft): Promise<CreateResult> {
  const offerId = d.allegro_offer_id;
  if (!offerId) return { draftId: d.id, status: d.status, error: 'Szkic nie ma numeru oferty w Allegro' };
  const { data: o } = await allegro<{ publication?: { status?: string } }>(d.allegro_account_id, `/sale/product-offers/${offerId}`);
  const current = o.publication?.status ?? null;
  if (current === 'ENDED') return { draftId: d.id, status: d.status, error: `Oferta ${offerId} jest zakończona w Allegro.` };
  // Aktywacja w toku: tylko sprawdzamy stan, bez drugiego polecenia.
  const p = d.status === 'PENDING_PUBLISH' && current !== 'ACTIVE'
    ? { status: 'PENDING_PUBLISH' as const, error: null }
    : await activateOffer(d.allegro_account_id, offerId, current);
  await savePublished(admin, d, offerId, p);
  return { draftId: d.id, status: p.status, offerId, error: p.error ?? undefined };
}

/**
 * Kontrola po stronie serwera tuż przed wysłaniem: treść zgodna z zasadami oraz marża i zarobek ≥ progu dla ceny szkicu.
 * Prowizję pobieramy z Allegro na nowo (migawkę w szkicu zapisuje przeglądarka). Zwraca powód odmowy albo null.
 */
async function publishBlocker(admin: Admin, d: Draft): Promise<string | null> {
  const issues = validateOfferContent(d.content, { brand: typeof d.source_data?.brand === 'string' ? d.source_data.brand : null });
  if (issues.length) return `Opis nie spełnia zasad oferty: ${issues.map((i) => i.message).join('; ')}`;
  const defs = await categoryParameters(d.allegro_account_id, d.category_id);
  const checks = await draftChecks(d.allegro_account_id, d.category_id, defs, enforceFixedParameters(defs, d.parameters));
  if (checks.missingParams.length) return `Uzupełnij wymagane parametry: ${checks.missingParams.join(', ')}.`;
  if (checks.eanConflict) {
    await admin.from('drafts').update({ source_data: { ...d.source_data, ...checks } }).eq('id', d.id);
    return eanConflictText(checks.eanConflict);
  }
  const input = d.calculation?.input;
  const price = Number(d.price_gross);
  if (!input || d.purchase_gross == null || Math.abs(input.saleGross - price) > 0.005 || Math.abs(input.purchaseGross - Number(d.purchase_gross)) > 0.005
    || input.categoryId !== d.category_id) {
    return 'Kalkulacja nie odpowiada cenie, kosztowi zakupu lub kategorii szkicu — zapisz szkic ponownie i zaakceptuj.';
  }
  const { data: settings } = await admin.from('pricing_settings').select('delivery_fee_gross, thresholds, min_profit_net').maybeSingle();
  const minProfitNet = Number(settings?.min_profit_net ?? MIN_PROFIT_NET);
  const thresholds = (settings?.thresholds as MarginThreshold[] | undefined) ?? DEFAULT_THRESHOLDS;
  const commissionGross = await commissionPreview(d.allegro_account_id, d.category_id, price);
  if (Math.abs(commissionGross - input.commissionGross) > 0.005) {
    return `Prowizja Allegro zmieniła się (${input.commissionGross.toFixed(2)} → ${commissionGross.toFixed(2)} zł) — zapisz szkic ponownie i zaakceptuj.`;
  }
  const r = calculate({ saleGross: price, purchaseGross: Number(d.purchase_gross), commissionGross, deliveryFeeGross: Number(settings?.delivery_fee_gross ?? 0) });
  if (!meetsThreshold(price, r, thresholds, minProfitNet)) {
    return `Marża ${formatPct(r.marginPct)} i zarobek ${r.profitNet.toFixed(2)} zł nie spełniają progu ${requiredMargin(price, thresholds)}% i minimum ${minProfitNet} zł — popraw cenę.`;
  }
  return null;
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

  const { data: imgs } = await admin.from('draft_images').select('id, storage_path, allegro_url').eq('draft_id', d.id).order('position');
  if (!imgs?.length) throw new HttpError(409, 'Szkic nie ma zdjęć', 'NO_IMAGES');
  const list = imgs.slice(0, 16);
  const urls: string[] = new Array(list.length);
  let cursor = 0;
  let persistedAny = false;
  const uploadWorker = async () => {
    for (;;) {
      const idx = cursor++;
      if (idx >= list.length) return;
      const img = list[idx];
      if (img.allegro_url) {
        urls[idx] = img.allegro_url;
        continue;
      }
      const file = await admin.storage.from('product-images').download(img.storage_path);
      if (file.error) throw new HttpError(503, 'Magazyn zdjęć jest niedostępny', 'STORAGE');
      const uploadedUrl = await uploadImage(d.allegro_account_id, new Uint8Array(await file.data.arrayBuffer()));
      urls[idx] = uploadedUrl;
      const { error: cacheErr } = await admin.from('draft_images').update({ allegro_url: uploadedUrl }).eq('id', img.id).eq('draft_id', d.id);
      if (!cacheErr) persistedAny = true;
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(4, list.length) }, () => uploadWorker()));
  } finally {
    // Trigger draft_images_version podbija image_set_version przy każdym UPDATE; zapis cache allegro_url nie zmienia zestawu zdjęć.
    if (persistedAny) {
      await admin.from('drafts').update({ image_set_version: d.image_set_version }).eq('id', d.id);
    }
  }

  const defs = await categoryParameters(d.allegro_account_id, d.category_id);
  const describes = new Set(defs.filter((p) => p.options?.describesProduct).map((p) => p.id));
  const known = new Set(defs.map((p) => p.id));
  const params = enforceFixedParameters(defs, d.parameters.filter((p) => known.has(p.id)));
  const productParams = toAllegroParameters(params.filter((p) => describes.has(p.id)));
  const offerParams = toAllegroParameters(params.filter((p) => !describes.has(p.id)));

  return {
    name: d.title,
    external: { id: d.id },
    productSet: [{
      product: { name: d.title, category: { id: d.category_id }, parameters: productParams, images: urls },
      quantity: { value: 1 },
      ...gpsrFields(def),
    }],
    category: { id: d.category_id },
    parameters: offerParams,
    sellingMode: { format: 'BUY_NOW', price: { amount: Number(d.price_gross).toFixed(2), currency: 'PLN' } },
    // Liczba sztuk z ustawień konta (kreator jej nie edytuje); oferta do wyczerpania przedmiotów, bez wznawiania.
    stock: { available: Number(def.stock) || d.stock || 1, unit: 'UNIT' },
    publication: { status: 'INACTIVE', duration: null, republish: false },
    ...(def.invoice ? { payments: { invoice: def.invoice } } : {}),
    ...(def.tax_subject || def.tax_rate_cz ? { taxSettings: {
      ...(def.tax_subject ? { subject: def.tax_subject } : {}),
      ...(def.tax_rate_cz ? { rates: [{ rate: def.tax_rate_cz, countryCode: 'CZ' }] } : {}),
    } } : {}),
    ...(def.wholesale_price_list ? { discounts: { wholesalePriceList: { id: def.wholesale_price_list } } } : {}),
    ...(def.additional_services ? { additionalServices: { id: def.additional_services } } : {}),
    // Czas wysyłki z terminu dostawy amazon.pl (gdy świeży), inaczej z ustawień konta.
    delivery: { shippingRates: { id: def.shipping_rates }, handlingTime: (await freshHandlingTime(d.id)) ?? def.handling_time },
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
 * Tworzy ofertę dla zaakceptowanego szkicu i od razu ją wystawia. Wywołanie wyłącznie po approve_draft:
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
  const { data: op } = await admin.from('allegro_operations').select(OP_COLUMNS).eq('idempotency_key', key).single<Operation>();
  if (!op) throw new Error('allegro_operations: brak operacji');

  // Numer oferty już znany (potwierdzona operacja, odpowiedź 202 albo wcześniejsza próba): odczyt zamiast drugiego POST.
  const knownId = d.allegro_offer_id ?? op.allegro_offer_id;
  if (knownId) {
    try {
      const { data: offer } = await allegro<{ id: string; publication?: { status?: string } }>(d.allegro_account_id, `/sale/product-offers/${knownId}`);
      const p = await markCreated(admin, d, op, offer.id, offer.publication?.status ?? null);
      return { draftId, status: p.status, offerId: offer.id, error: p.error ?? undefined };
    } catch (e) {
      if (e instanceof AllegroError && e.status === 404) {
        // Allegro potwierdza, że oferty nie ma: nowa oferta dopiero po ponownym zapisie i akceptacji szkicu (nowa operacja).
        const msg = `Allegro nie ma oferty ${knownId} (nie powstała lub została usunięta). Sprawdź w Allegro, potem zapisz szkic i zaakceptuj ponownie.`;
        await admin.from('drafts').update({ allegro_offer_id: null }).eq('id', d.id);
        await failDraft(admin, d.id, op.status === 'confirmed' ? null : op, 'ERROR', msg);
        return { draftId, status: 'ERROR', error: msg };
      }
      const msg = e instanceof HttpError ? e.message : 'Nie udało się sprawdzić stanu w Allegro';
      await failDraft(admin, d.id, op.status === 'confirmed' ? null : op, 'UNCERTAIN', `Oferta ${knownId}: ${msg}. Ponów sprawdzenie później.`);
      return { draftId, status: 'UNCERTAIN', offerId: knownId, error: msg };
    }
  }

  // Inne wywołanie może właśnie wysyłać tę operację (dwie karty, podwójne kliknięcie, ponowienie z kolejki).
  if (op.status === 'sent' && Date.now() - new Date(op.updated_at).getTime() < IN_FLIGHT_MS) {
    return { draftId, status: 'CREATING', error: 'Publikacja już trwa — sprawdź stan za chwilę.' };
  }

  // Przed każdym POST sprawdzamy, czy oferta z tego szkicu już powstała (przerwane lub niepewne wcześniejsze wywołanie).
  try {
    const existing = await findExisting(d);
    if (existing) {
      const p = await markCreated(admin, d, op, existing.id, existing.status);
      return { draftId, status: p.status, offerId: existing.id, error: p.error ?? undefined };
    }
  } catch (e) {
    const msg = e instanceof HttpError ? e.message : 'Nie udało się sprawdzić stanu w Allegro';
    await failDraft(admin, d.id, op, 'UNCERTAIN', `${msg}. Ponów sprawdzenie później.`);
    return { draftId, status: 'UNCERTAIN', error: msg };
  }

  let blocker: string | null;
  try {
    blocker = await publishBlocker(admin, d);
  } catch (e) {
    // Prowizja chwilowo niedostępna: szkic zostaje w obecnym stanie, ponowienie z kolejki sprawdzi go jeszcze raz.
    return { draftId, status: d.status, error: `Nie udało się sprawdzić szkicu w Allegro: ${e instanceof HttpError ? e.message : 'błąd Allegro'}` };
  }
  if (blocker) {
    await failDraft(admin, d.id, op, 'ERROR', blocker);
    return { draftId, status: 'ERROR', error: blocker };
  }

  // Atomowe przejęcie operacji: tylko jedno wywołanie z tą samą liczbą prób dochodzi do POST.
  const { data: claimed } = await admin.from('allegro_operations').update({ status: 'sent', attempts: op.attempts + 1, updated_at: new Date().toISOString() })
    .eq('id', op.id).eq('attempts', op.attempts).select('id');
  if (!claimed?.length) return { draftId, status: 'CREATING', error: 'Publikacja już trwa — sprawdź stan za chwilę.' };
  await admin.from('drafts').update({ status: 'CREATING', last_error: null }).eq('id', d.id);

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
    // Numer zapisujemy od razu: gdy dalszy zapis się nie uda, ponowienie odczyta tę ofertę zamiast wysyłać drugi POST.
    await admin.from('allegro_operations').update({ allegro_offer_id: offerId, ...(res.status === 202 ? { response: { status: 202, location: res.headers.get('location') } } : {}) }).eq('id', op.id);
    if (res.status === 202) {
      // Walidacja asynchroniczna: numer już nadany, potwierdzenie przy kolejnym sprawdzeniu stanu.
      await admin.from('drafts').update({ allegro_offer_id: offerId }).eq('id', d.id);
      return { draftId, status: 'CREATING', offerId };
    }
    const p = await markCreated(admin, d, op, offerId, res.data?.publication?.status ?? null);
    return { draftId, status: p.status, offerId, error: p.error ?? undefined };
  } catch (e) {
    if (e instanceof AllegroError && e.status < 500 && e.code !== 'NETWORK') {
      const msg = (await catalogMessage(d.allegro_account_id, e.details, extractEanFromParams(d.parameters))) ?? e.message;
      await failDraft(admin, d.id, op, 'ERROR', msg, e.details);
      return { draftId, status: 'ERROR', error: msg };
    }
    const msg = e instanceof HttpError ? e.message : 'Brak potwierdzenia z Allegro';
    await failDraft(admin, d.id, op, 'UNCERTAIN', `${msg}. Stan zostanie uzgodniony z Allegro przed ponowieniem.`);
    return { draftId, status: 'UNCERTAIN', error: msg };
  }
}

/** Sprawdza wynik asynchronicznego utworzenia (202) i potwierdza ofertę, gdy Allegro zakończyło walidację. */
export async function confirmPendingCreate(draftId: string): Promise<CreateResult> {
  const admin = supabaseAdmin();
  const { data: d } = await admin.from('drafts').select('*').eq('id', draftId).single<Draft>();
  if (!d) throw new HttpError(404, 'Nie znaleziono szkicu');
  // CREATING bez numeru oferty: wywołanie przerwało się przed odpowiedzią Allegro — uzgadniamy jak stan niepewny.
  if (d.status === 'UNCERTAIN' || (d.status === 'CREATING' && !d.allegro_offer_id)) return createOfferFromDraft(draftId);
  if (d.status === 'CREATED_INACTIVE' || d.status === 'PENDING_PUBLISH') return publishCreated(admin, d);
  if (d.status !== 'CREATING') return { draftId, status: d.status };
  const { data: op } = await admin.from('allegro_operations').select(OP_COLUMNS)
    .eq('draft_id', d.id).eq('kind', 'create_offer').order('created_at', { ascending: false }).limit(1).single<Operation>();
  if (!op) return { draftId, status: d.status };
  const location = (op.response as { location?: string } | null)?.location;
  if (location) {
    const { data: acc } = await admin.from('allegro_accounts')
      .select('environment')
      .eq('id', d.allegro_account_id)
      .maybeSingle<{ environment: AllegroAccountRow['environment'] }>();
    if (!acc) throw new HttpError(404, 'Nieznane konto Allegro');
    const apiOrigin = hosts(acc.environment).api;
    let u: URL | null = null;
    try {
      u = new URL(location, apiOrigin);
    } catch {
      u = null;
    }
    if (!u || u.origin !== apiOrigin || !u.pathname.startsWith('/sale/')) {
      await failDraft(admin, d.id, op, 'ERROR', 'Allegro zwróciło nieprawidłowy adres statusu operacji');
      return { draftId, status: 'ERROR', error: 'Nieprawidłowy adres statusu operacji' };
    }
    const r = await allegro<unknown>(d.allegro_account_id, `${u.pathname}${u.search}`).catch((e) => e as AllegroError);
    if (r instanceof AllegroError) {
      if (r.status === 404 || r.status === 409) return { draftId, status: 'CREATING' };
      const msg = (await catalogMessage(d.allegro_account_id, r.details, extractEanFromParams(d.parameters))) ?? r.message;
      await failDraft(admin, d.id, op, 'ERROR', msg, r.details);
      return { draftId, status: 'ERROR', error: msg };
    }
    if (r.status === 202) return { draftId, status: 'CREATING' };
  }
  const { data: offer } = await allegro<{ id: string; publication?: { status?: string } }>(d.allegro_account_id, `/sale/product-offers/${d.allegro_offer_id}`);
  const p = await markCreated(admin, d, op, offer.id, offer.publication?.status ?? null);
  return { draftId, status: p.status, offerId: offer.id, error: p.error ?? undefined };
}
