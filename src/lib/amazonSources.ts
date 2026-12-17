import 'server-only';
// Odczyty zapasowych źródeł Amazon z karty produktu (przez wtyczkę). Cen ofert nie zmieniają — służą do porównania.
import { ExtensionAmazonPayloadSchema, normalizeAmazonUrl, normalizeExtensionProduct } from '@/lib/amazonSource';
import { DELIVERY_REFRESH_HOURS } from '@/lib/deliverySync';
import { requireSession, supabaseAdmin } from '@/lib/supabase';

/**
 * Zajmuje do `limit` kart z listy (najdawniej sprawdzane pierwsze), tak żeby kilka komputerów z otwartą Wystawiarką nie czytało tej samej:
 * zapis udaje się tylko wtedy, gdy nikt inny nie zajął karty od chwili wyboru. Bez `cutoff` (ręczne odświeżenie) zajmuje wszystkie.
 * Zwraca id zajęte przez to wywołanie.
 */
export async function claimChecks(table: 'offer_amazon' | 'draft_delivery' | 'amazon_sources', key: 'offer_id' | 'draft_id' | 'id',
  candidates: { id: string; allegro_account_id?: string }[], known: Set<string>, cutoff: string | null, limit: number): Promise<Set<string>> {
  const admin = supabaseAdmin();
  const claimed = new Set<string>();
  const take = (rows: unknown[] | null) => (rows ?? []).forEach((r) => claimed.add(String((r as Record<string, unknown>)[key])));
  // Kilka podejść: gdy inny komputer zajął część kart, bierzemy kolejne z listy.
  for (let from = 0; claimed.size < limit && from < Math.min(candidates.length, limit * 4);) {
    const batch = candidates.slice(from, from + limit - claimed.size);
    from += batch.length;
    const now = new Date().toISOString();
    const old = batch.filter((c) => known.has(c.id)).map((c) => c.id);
    const fresh = batch.filter((c) => !known.has(c.id)).map((c) => ({ [key]: c.id, allegro_account_id: c.allegro_account_id, checked_at: now }));
    if (old.length) {
      const q = admin.from(table).update({ checked_at: now }).in(key, old);
      take((await (cutoff ? q.or(`checked_at.is.null,checked_at.lt.${cutoff}`) : q).select(key)).data);
    }
    if (fresh.length) take((await admin.from(table).upsert(fresh, { onConflict: key, ignoreDuplicates: true }).select(key)).data);
  }
  return claimed;
}

/** Aktywne źródła zapasowe do odczytu, najdawniej sprawdzane najpierw. Wybrane od razu oznacza jako sprawdzane. */
export async function dueSourceChecks(limit = 3): Promise<{ sourceId: string; url: string }[]> {
  await requireSession();
  const admin = supabaseAdmin();
  const cutoff = new Date(Date.now() - DELIVERY_REFRESH_HOURS * 3_600_000).toISOString();
  const { data } = await admin.from('amazon_sources').select('id, url_normalized')
    .eq('role', 'backup').not('product_id', 'is', null).like('url_normalized', 'https://www.amazon.pl/%')
    .or(`checked_at.is.null,checked_at.lt.${cutoff}`).order('checked_at', { ascending: true, nullsFirst: true }).limit(limit * 4);
  if (!data?.length) return [];
  const mine = await claimChecks('amazon_sources', 'id', data, new Set(data.map((s) => s.id)), cutoff, limit);
  return data.filter((s) => mine.has(s.id)).map((s) => ({ sourceId: s.id, url: s.url_normalized }));
}

export async function saveSourceRead(sourceId: string, read: { product?: unknown; error?: string | null }) {
  await requireSession();
  const admin = supabaseAdmin();
  const { data: s } = await admin.from('amazon_sources').select('id, url_normalized, last_price').eq('id', sourceId).not('product_id', 'is', null).maybeSingle();
  const link = s && normalizeAmazonUrl(s.url_normalized);
  if (!s || !link) return { ok: false as const, error: 'Nie znaleziono źródła Amazon' };
  const raw = read.error ? null : ExtensionAmazonPayloadSchema.safeParse(read.product);
  const p = raw?.success ? normalizeExtensionProduct(raw.data, link) : null;
  const now = new Date().toISOString();
  // Po błędzie zostaje ostatnia udana cena z jej datą.
  const error = read.error ?? (!p ? 'Wtyczka zwróciła niepełne dane karty'
    : p.price == null ? 'Nie odczytano ceny (produkt może być niedostępny)' : p.currency !== 'PLN' ? `Cena w walucie ${p.currency} — obsługujemy tylko PLN` : null);
  if (error || p?.price == null) {
    await admin.from('amazon_sources').update({ checked_at: now, last_error: error?.slice(0, 300) ?? null }).eq('id', s.id);
    return { ok: true as const, price: null };
  }
  await admin.from('amazon_sources').update({ last_price: p.price, currency: 'PLN', price_read_at: now, checked_at: now, last_error: null }).eq('id', s.id);
  if (s.last_price == null || Math.abs(Number(s.last_price) - p.price) >= 0.01) {
    await admin.from('amazon_price_history').insert({ amazon_source_id: s.id, price: p.price, read_at: now });
  }
  return { ok: true as const, price: p.price };
}
