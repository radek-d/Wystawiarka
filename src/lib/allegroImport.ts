import 'server-only';
// Pełny import asortymentu konta Allegro do rejestru ofert (tylko odczyt z Allegro): stronicowanie, oferty aktywne,
// nieaktywne i zakończone. Aktualizuje wpisy po parze (konto, numer oferty), także zarchiwizowane;
// nie rusza powiązań Amazon, szkicu ani archiwum. Oferty, których Allegro już nie zwraca, dostają status DELETED.
import { allegro, AllegroError } from '@/lib/allegroClient';
import { supabaseAdmin } from '@/lib/supabase';

const PAGE = 1000;
const SYNC_LEASE_MS = 5 * 60_000;
const activeSyncs = new Set<string>();

type ListedOffer = { id: string; name: string; primaryImage?: { url?: string } | null; category?: { id: string }; sellingMode?: { price?: { amount: string } }; publication?: { status?: string; startedAt?: string | null } };
type Listing = { offers: ListedOffer[]; totalCount: number };

const toRow = (account: string, o: ListedOffer) => ({
  allegro_account_id: account, allegro_offer_id: o.id, title: o.name, status: o.publication?.status ?? null,
  price_gross: o.sellingMode?.price?.amount != null ? Number(o.sellingMode.price.amount) : null,
  category_id: o.category?.id ?? null, image_url: o.primaryImage?.url ?? null, started_at: o.publication?.startedAt ?? null, updated_at: new Date().toISOString(),
});

async function upsertOffers(account: string, offers: ListedOffer[]) {
  if (!offers.length) return;
  const { error } = await supabaseAdmin().from('offers').upsert(offers.map((o) => toRow(account, o)), { onConflict: 'allegro_account_id,allegro_offer_id' });
  if (error) throw new Error(`offers upsert: ${error.message}`);
}

async function saveState(account: string, values: Record<string, unknown>) {
  const { error } = await supabaseAdmin().from('allegro_sync_state').upsert({ allegro_account_id: account, ...values, updated_at: new Date().toISOString() });
  if (error) throw new Error(`allegro_sync_state: ${error.message}`);
}

/**
 * Odczyt ofert po numerach i zapis. Numery, których Allegro już nie zwraca (usunięte), oznaczamy w rejestrze jako DELETED
 * (bez archiwizacji i bez zmian powiązań Amazon czy szkicu).
 */
async function refreshOffers(account: string, ids: string[]): Promise<number> {
  let found = 0;
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const { data } = await allegro<Listing>(account, '/sale/offers', { query: { 'offer.id': chunk, limit: '100' } });
    // Bez działającego filtra brak numeru w odpowiedzi nic by nie znaczył — nie oznaczamy wtedy niczego jako usuniętego.
    if (data.offers.some((o) => !chunk.includes(o.id))) throw new Error('Allegro zwróciło oferty spoza filtra offer.id');
    await upsertOffers(account, data.offers);
    found += data.offers.length;
    const seen = new Set(data.offers.map((o) => o.id));
    const gone = chunk.filter((id) => !seen.has(id));
    if (gone.length) {
      const { error } = await supabaseAdmin().from('offers').update({ status: 'DELETED', updated_at: new Date().toISOString() })
        .eq('allegro_account_id', account).in('allegro_offer_id', gone);
      if (error) throw new Error(`offers DELETED: ${error.message}`);
      // Szkice tych ofert też dostają znacznik, żeby zniknęły z zakładki „W Allegro”.
      await supabaseAdmin().from('drafts').update({ status: 'DELETED_IN_ALLEGRO' })
        .eq('allegro_account_id', account).in('allegro_offer_id', gone);
    }
  }
  return found;
}

/** Najnowsze zdarzenie ofert konta (bez `from` Allegro zwraca zdarzenia z ostatnich 24 h od najstarszego). */
async function newestEventId(account: string, deadline?: number, maxPages = 100): Promise<string | null> {
  let last: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    if (deadline !== undefined && Date.now() > deadline) return last;
    const from: string | undefined = last ?? undefined;
    const { data } = await allegro<EventPage>(account, '/sale/offer-events', { query: { limit: '1000', from } });
    const list: EventPage['offerEvents'] = data.offerEvents ?? [];
    if (list.length) last = list[list.length - 1].id;
    if (list.length < 1000) return last;
  }
  return last;
}

type ImportResult = { imported: number; total: number; done: boolean; skipped?: boolean };

async function runImportAssortment(account: string, deadline?: number): Promise<ImportResult> {
  const admin = supabaseAdmin();
  const { data: state, error } = await admin.from('allegro_sync_state').select('import_offset, import_started_at').eq('allegro_account_id', account).maybeSingle();
  if (error) throw new Error(`allegro_sync_state: ${error.message}`);
  let offset: number = state?.import_offset ?? 0;
  let startedAt: string = state?.import_started_at ?? '';
  if (state?.import_offset == null) {
    startedAt = new Date().toISOString();
    const head = await newestEventId(account, deadline);
    await saveState(account, { import_offset: 0, import_started_at: startedAt, last_event_id: head });
  }
  const late = () => deadline !== undefined && Date.now() > deadline;

  let total = 0, imported = 0;
  for (;;) {
    if (late()) return { imported, total, done: false };
    const { data } = await allegro<Listing>(account, '/sale/offers', { query: { limit: String(PAGE), offset: String(offset) } });
    total = data.totalCount;
    await upsertOffers(account, data.offers);
    imported += data.offers.length;
    if (!data.offers.length) break;
    offset += PAGE;
    await saveState(account, { import_offset: offset });
    if (offset >= total) break;
  }

  // Wpisy nieodświeżone od startu importu nie pojawiły się na żadnej stronie. Stronicowanie po offset może przesunąć się
  // przy zmianach w trakcie, więc każdy taki numer sprawdzamy w Allegro, zanim oznaczymy go jako usunięty.
  for (let guard = 0; guard < 200; guard++) {
    if (late()) return { imported, total, done: false };
    const { data: stale, error: sErr } = await admin.from('offers').select('allegro_offer_id').eq('allegro_account_id', account)
      .lt('updated_at', startedAt).is('archived_at', null).or('status.is.null,status.neq.DELETED').limit(500);
    if (sErr) throw new Error(`offers: ${sErr.message}`);
    if (!stale?.length) break;
    await refreshOffers(account, stale.map((r) => r.allegro_offer_id as string));
  }

  await saveState(account, { import_offset: null, import_started_at: null, last_full_import_at: new Date().toISOString() });
  return { imported, total, done: true };
}

/**
 * Pełny import ze wznowieniem: postęp (import_offset) zapisujemy po każdej stronie, więc przerwany import
 * (limit czasu funkcji, `deadline`) kolejne wywołanie kontynuuje od tej samej strony. Przed startem zapamiętujemy
 * najnowsze zdarzenie jako kursor: zmiany z czasu importu synchronizacja przyrostowa odtworzy po jego zakończeniu.
 */
export async function importAssortment(account: string, deadline?: number): Promise<ImportResult> {
  if (activeSyncs.has(account)) return { imported: 0, total: 0, done: false, skipped: true };
  const admin = supabaseAdmin();
  const { data: state, error } = await admin.from('allegro_sync_state')
    .select('import_offset, updated_at')
    .eq('allegro_account_id', account)
    .maybeSingle();
  if (error) throw new Error(`allegro_sync_state: ${error.message}`);
  if (state?.import_offset != null && state.updated_at && Date.now() - new Date(state.updated_at).getTime() < SYNC_LEASE_MS) {
    return { imported: 0, total: 0, done: false, skipped: true };
  }
  activeSyncs.add(account);
  try {
    return await runImportAssortment(account, deadline);
  } finally {
    activeSyncs.delete(account);
  }
}

type EventPage = { offerEvents: { id: string; offer: { id: string } }[] };

/**
 * Synchronizacja przyrostowa: GET /sale/offer-events od zapisanego zdarzenia, odczyt zmienionych ofert i zapis.
 * Kursor zapisujemy dopiero po zapisie zmian. Bez kursora, przy niedokończonym imporcie lub gdy Allegro nie zna już kursora
 * (zdarzenia żyją ok. 24 h) — pełny import (ze wznowieniem), a potem zdarzenia od kursora zapisanego przed importem.
 */
export async function syncAccountEvents(account: string, deadline?: number): Promise<{ events: number; offers: number; fullImport: boolean; done: boolean; skipped?: boolean }> {
  if (activeSyncs.has(account)) return { events: 0, offers: 0, fullImport: false, done: false, skipped: true };
  const admin = supabaseAdmin();
  const { data: state, error } = await admin.from('allegro_sync_state')
    .select('last_event_id, last_full_import_at, import_offset, last_error, updated_at')
    .eq('allegro_account_id', account)
    .maybeSingle();
  if (error) throw new Error(`allegro_sync_state: ${error.message}`);
  if (state?.updated_at && !state.last_error && Date.now() - new Date(state.updated_at).getTime() < SYNC_LEASE_MS) {
    return { events: 0, offers: 0, fullImport: false, done: false, skipped: true };
  }
  activeSyncs.add(account);
  try {
    await saveState(account, {});
    let fullImport = false;
    const runImport = async () => {
      fullImport = true;
      if (!(await runImportAssortment(account, deadline)).done) return null;
      const { data: s } = await admin.from('allegro_sync_state').select('last_event_id').eq('allegro_account_id', account).maybeSingle();
      return { cursor: (s?.last_event_id as string | null) ?? null };
    };
    let cursor: string | null = state?.last_event_id ?? null;
    if (state?.import_offset != null || (!cursor && !state?.last_full_import_at)) {
      const r = await runImport();
      if (!r) return { events: 0, offers: 0, fullImport, done: false };
      cursor = r.cursor;
    }
  let events = 0, offers = 0;
  for (;;) {
    if (deadline !== undefined && Date.now() > deadline) return { events, offers, fullImport, done: false };
    let page: EventPage;
    try {
      page = (await allegro<EventPage>(account, '/sale/offer-events', { query: { limit: '1000', from: cursor ?? undefined } })).data;
    } catch (e) {
      if (cursor && !fullImport && e instanceof AllegroError && (e.status === 400 || e.status === 404 || e.status === 422)) {
        const r = await runImport();
        if (!r) return { events, offers, fullImport, done: false };
        cursor = r.cursor;
        continue;
      }
      throw e;
    }
    const list = page.offerEvents ?? [];
    if (!list.length) break;
    offers += await refreshOffers(account, [...new Set(list.map((ev) => ev.offer.id))]);
    events += list.length;
    cursor = list[list.length - 1].id;
    await saveState(account, { last_event_id: cursor });
    if (list.length < 1000) break;
  }
    await saveState(account, { last_sync_at: new Date().toISOString(), last_error: null });
    return { events, offers, fullImport, done: true };
  } finally {
    activeSyncs.delete(account);
  }
}

/**
 * Synchronizacja przyrostowa połączonych kont, od konta najdawniej zsynchronizowanego (przy braku czasu drugie konto
 * dostaje pierwszeństwo w następnym uruchomieniu). Błąd jednego konta nie zatrzymuje pozostałych i trafia do diagnostyki.
 */
export async function refreshAllAssortments(deadline?: number) {
  const admin = supabaseAdmin();
  const { data: conns } = await admin.from('allegro_connections').select('allegro_account_id').eq('status', 'connected');
  const { data: states } = await admin.from('allegro_sync_state').select('allegro_account_id, last_sync_at');
  const lastSync = new Map((states ?? []).map((s) => [s.allegro_account_id as string, (s.last_sync_at as string | null) ?? '']));
  const accounts = (conns ?? []).map((c) => c.allegro_account_id as string)
    .sort((a, b) => (lastSync.get(a) ?? '').localeCompare(lastSync.get(b) ?? ''));
  const results = [];
  for (const account of accounts) {
    if (deadline !== undefined && Date.now() > deadline) { results.push({ account, ok: true, skipped: true }); continue; }
    try {
      results.push({ account, ok: true, ...(await syncAccountEvents(account, deadline)) });
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Nieznany błąd';
      await admin.from('allegro_sync_state').upsert({ allegro_account_id: account, last_error: message, updated_at: new Date().toISOString() });
      await admin.from('diagnostic_events').insert({ module: 'allegro_sync', code: 'SYNC_EVENTS_FAILED', message, allegro_account_id: account });
      results.push({ account, ok: false, error: message });
    }
  }
  return results;
}
