// Import danych z linku Amazon: normalizacja, wykrycie wcześniej zapisanego produktu i odczyt karty.
// Gdy Amazon blokuje odczyt, zwraca kod błędu, a kreator proponuje wtyczkę lub ręczne wklejenie.
import { z } from 'zod';
import { AmazonImportError, fetchAmazonProduct, normalizeAmazonUrl } from '@/lib/amazonSource';
import { errorResponse, HttpError, readJson, requireSession, supabaseServer } from '@/lib/supabase';

const Body = z.object({ url: z.string().min(5).max(2000), fetch: z.boolean().default(true) });

export async function POST(req: Request) {
  try {
    await requireSession();
    const { url, fetch: doFetch } = await readJson(req, Body);
    const link = normalizeAmazonUrl(url);
    if (!link) throw new HttpError(400, 'To nie jest link do produktu Amazon (brak ASIN)', 'INVALID_LINK');

    const sb = await supabaseServer();
    const { data: sources } = await sb.from('amazon_sources').select('id')
      .or(`url_normalized.eq."${link.url}",and(marketplace.eq."${link.marketplace}",asin.eq.${link.asin})`);
    const ids = (sources ?? []).map((s) => s.id);
    const [{ data: drafts }, { data: offers }] = ids.length
      ? await Promise.all([
          sb.from('drafts').select('id, title, status, allegro_account_id, allegro_accounts(name)').in('amazon_source_id', ids).limit(20),
          sb.from('offers').select('id, allegro_offer_id, title, status, allegro_account_id, allegro_accounts(name)').in('amazon_source_id', ids).limit(20),
        ])
      : [{ data: [] }, { data: [] }];

    let product = null;
    let importError: { code: string; message: string } | null = null;
    if (doFetch) {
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
