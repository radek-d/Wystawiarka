'use server';
// Prywatna lista produktów do generowania ofert. Zapisy idą z sesją użytkownika, więc właściciela pilnuje RLS.
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { ExtensionAmazonPayloadSchema, normalizeAmazonUrl, normalizeExtensionProduct } from '@/lib/amazonSource';
import { parseBatchAmazonUrls } from '@/lib/autoQueueHelpers';
import { HttpError, requireSession, supabaseServer } from '@/lib/supabase';

const errorText = (e: unknown) => (e instanceof HttpError ? e.message : e instanceof z.ZodError ? 'Sprawdź wpisane dane' : 'Nieoczekiwany błąd');
const MAX_ADD = 200;

/** Dodaje produkty po linkach amazon.pl (jeden w wierszu). Produkty, które już są na liście, zostają bez zmian. */
export async function addProducts(text: string): Promise<{ ok: true; added: { id: string; url: string }[]; existing: number; invalid: number } | { ok: false; error: string }> {
  try {
    const s = await requireSession();
    const { valid, invalid } = parseBatchAmazonUrls(z.string().max(200_000).parse(text));
    if (!valid.length) return { ok: false, error: 'Nie ma tu linku do produktu z amazon.pl (z /dp/ i numerem ASIN).' };
    if (valid.length > MAX_ADD) return { ok: false, error: `Za dużo linków naraz: ${valid.length}. Wklej najwyżej ${MAX_ADD}.` };
    const { data, error } = await (await supabaseServer()).from('saved_products').upsert(valid.map((v) => ({
      user_id: s.userId, dedupe_key: `${v.marketplace}:${v.asin}`, name: `${v.marketplace} ${v.asin}`, amazon_url: v.url, marketplace: v.marketplace, asin: v.asin,
    })), { onConflict: 'user_id,dedupe_key', ignoreDuplicates: true }).select('id, amazon_url');
    if (error || !data) return { ok: false, error: 'Nie udało się dodać produktów' };
    revalidatePath('/saved');
    return { ok: true, added: data.map((r) => ({ id: r.id, url: r.amazon_url })), existing: valid.length - data.length, invalid: invalid.length };
  } catch (e) {
    return { ok: false, error: errorText(e) };
  }
}

/** Nazwa i cena z karty Amazon odczytanej przez wtyczkę. Nazwę zapisujemy także wtedy, gdy karta nie pokazuje ceny w zł. */
export async function saveRead(id: string, product: unknown): Promise<string | null> {
  try {
    await requireSession();
    const sb = await supabaseServer();
    const { data: row } = await sb.from('saved_products').select('id, amazon_url').eq('id', z.uuid().parse(id)).maybeSingle();
    const link = row && normalizeAmazonUrl(row.amazon_url);
    if (!link) return 'Nie znaleziono produktu na Twojej liście';
    const p = normalizeExtensionProduct(ExtensionAmazonPayloadSchema.parse(product), link);
    const price = p.currency === 'PLN' ? p.price : null;
    const { error } = await sb.from('saved_products').update({
      ...(p.title && { name: p.title.slice(0, 300) }), ...(price != null && { purchase_gross: price, purchase_read_at: p.readAt }), updated_at: p.readAt,
    }).eq('id', row.id);
    if (error) return 'Nie udało się zapisać odczytu';
    return price == null ? 'Karta nie pokazuje ceny w zł (produkt może być niedostępny)' : null;
  } catch (e) {
    return errorText(e);
  }
}

export async function saveNote(id: string, note: string): Promise<string | null> {
  try {
    await requireSession();
    const { data, error } = await (await supabaseServer()).from('saved_products')
      .update({ note: z.string().max(2000).parse(note), updated_at: new Date().toISOString() }).eq('id', z.uuid().parse(id)).select('id');
    return error || !data?.length ? 'Nie udało się zapisać notatki' : null;
  } catch (e) {
    return errorText(e);
  }
}

export async function removeProducts(ids: string[]): Promise<string | null> {
  try {
    await requireSession();
    const { data, error } = await (await supabaseServer()).from('saved_products').delete().in('id', z.array(z.uuid()).min(1).max(500).parse(ids)).select('id');
    if (error || !data?.length) return 'Nie udało się usunąć produktów z listy';
    revalidatePath('/saved');
    return null;
  } catch (e) {
    return errorText(e);
  }
}
