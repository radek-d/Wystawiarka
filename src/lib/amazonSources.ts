import 'server-only';
// Odczyty zapasowych źródeł Amazon z karty produktu (przez wtyczkę). Cen ofert nie zmieniają — służą do porównania.
import { ExtensionAmazonPayloadSchema, normalizeAmazonUrl, normalizeExtensionProduct } from '@/lib/amazonSource';
import { DELIVERY_REFRESH_HOURS } from '@/lib/deliverySync';
import { requireSession, supabaseAdmin } from '@/lib/supabase';

/** Aktywne źródła zapasowe do odczytu, najdawniej sprawdzane najpierw. Wybrane od razu oznacza jako sprawdzane. */
export async function dueSourceChecks(limit = 3): Promise<{ sourceId: string; url: string }[]> {
  await requireSession();
  const admin = supabaseAdmin();
  const cutoff = new Date(Date.now() - DELIVERY_REFRESH_HOURS * 3_600_000).toISOString();
  const { data } = await admin.from('amazon_sources').select('id, url_normalized')
    .eq('role', 'backup').not('product_id', 'is', null).like('url_normalized', 'https://www.amazon.pl/%')
    .or(`checked_at.is.null,checked_at.lt.${cutoff}`).order('checked_at', { ascending: true, nullsFirst: true }).limit(limit);
  if (!data?.length) return [];
  await admin.from('amazon_sources').update({ checked_at: new Date().toISOString() }).in('id', data.map((s) => s.id));
  return data.map((s) => ({ sourceId: s.id, url: s.url_normalized }));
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
