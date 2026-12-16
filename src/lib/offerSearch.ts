/**
 * Warunek wyszukiwania ofert po nazwie lub numerze dla `.or()` w Supabase; null, gdy nie ma czego szukać.
 * Znaki specjalne filtra (np. przecinek w „50,8 CM”) zamieniamy na „_”, czyli dowolny jeden znak, żeby tytuł nadal pasował.
 */
export function offerSearch(q: string | null | undefined): string | null {
  const text = q?.trim().slice(0, 120).replace(/\s+/g, ' ').replace(/[%_,()*"\\]/g, '_');
  return text && /[^_ ]/.test(text) ? `title.ilike.%${text}%,allegro_offer_id.eq.${text.replace(/\D/g, '') || '0'}` : null;
}
