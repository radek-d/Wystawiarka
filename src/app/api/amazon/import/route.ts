// Import danych z linku Amazon: normalizacja, wykrycie wcześniej zapisanego produktu i odczyt karty.
// Gdy Amazon blokuje odczyt, zwraca kod błędu, a kreator proponuje wtyczkę lub ręczne wklejenie.
import { z } from 'zod';
import {
  AmazonImportError,
  ExtensionAmazonPayloadSchema,
  fetchAmazonProduct,
  normalizeAmazonUrl,
  normalizeExtensionProduct,
} from '@/lib/amazonSource';
import { errorResponse, HttpError, readJson, requireSession, supabaseServer } from '@/lib/supabase';

const Body = z.object({
  url: z.string().min(5).max(2000),
  fetch: z.boolean().default(true),
  extensionProduct: ExtensionAmazonPayloadSchema.optional(),
});

export async function POST(req: Request) {
  try {
    await requireSession();
    const { url, fetch: doFetch, extensionProduct } = await readJson(req, Body);
    const link = normalizeAmazonUrl(url);
    if (!link) throw new HttpError(400, 'To nie jest link do produktu Amazon (brak ASIN)', 'INVALID_LINK');

    const sb = await supabaseServer();
    const [{ data: byUrl }, { data: byAsin }] = await Promise.all([
      sb.from('amazon_sources').select('id').eq('url_normalized', link.url),
      sb.from('amazon_sources').select('id').eq('marketplace', link.marketplace).eq('asin', link.asin),
    ]);
    const ids = [...new Set([...(byUrl ?? []), ...(byAsin ?? [])].map((s) => s.id))];
    const [{ data: drafts }, { data: offers }] = ids.length
      ? await Promise.all([
          sb.from('drafts').select('id, title, status, allegro_account_id, allegro_accounts(name)').in('amazon_source_id', ids).limit(20),
          sb.from('offers').select('id, allegro_offer_id, title, status, allegro_account_id, allegro_accounts(name)').in('amazon_source_id', ids).limit(20),
        ])
      : [{ data: [] }, { data: [] }];

    let product = null;
    let importError: { code: string; message: string } | null = null;
    if (extensionProduct) {
      const normalized = normalizeExtensionProduct(extensionProduct, link);
      if (normalized.title) product = normalized;
      else importError = { code: 'PARSE', message: 'Nie rozpoznano tytułu produktu z wtyczki.' };
    } else if (doFetch) {
      try {
        product = await fetchAmazonProduct(link.url);
      } catch (e) {
        if (!(e instanceof AmazonImportError)) throw e;
        importError = { code: e.code, message: e.message };
      }
    }
    return Response.json({ link, product, importError, related: { drafts: drafts ?? [], offers: offers ?? [] } });
  } catch (e) {
    return errorResponse(e);
  }
}
