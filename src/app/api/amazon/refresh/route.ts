// Odświeżanie w tle (DeliveryRefresher) przez zwykłe zapytania HTTP, nie akcje serwera:
// trwająca akcja serwera wstrzymuje w Next.js każdą nawigację, więc długie odczyty blokowałyby przełączanie stron.
import { z } from 'zod';
import { dueDeliveryChecks, dueOfferAmazonChecks, saveAmazonDelivery, saveOfferAmazonRead } from '@/app/(app)/drafts/actions';
import { dueSourceChecks, saveSourceRead } from '@/lib/amazonSources';
import { errorResponse, readJson, requireSession } from '@/lib/supabase';

export const maxDuration = 120;

/**
 * Karty amazon.pl do odczytania teraz: oferty z linkiem i szkice bez oferty.
 * ?account=<id>&force=1 — ręczne odświeżenie: wszystkie oferty konta z linkiem (do 200), bez szkiców.
 */
export async function GET(req: Request) {
  try {
    await requireSession();
    const q = new URL(req.url).searchParams;
    const account = z.uuid().safeParse(q.get('account'));
    if (q.get('force') === '1' && account.success) {
      return Response.json({ offers: await dueOfferAmazonChecks(200, { accountId: account.data, force: true }), drafts: [], sources: [] });
    }
    const [offers, drafts, sources] = await Promise.all([dueOfferAmazonChecks(5), dueDeliveryChecks(5), dueSourceChecks(3)]);
    return Response.json({ offers, drafts, sources });
  } catch (e) {
    return errorResponse(e);
  }
}

const Body = z.union([
  z.object({ sourceId: z.uuid(), product: z.unknown().optional(), error: z.string().max(500).nullish() }),
  z.object({ offerId: z.uuid(), product: z.unknown().optional(), error: z.string().max(500).nullish() }),
  z.object({ draftId: z.uuid(), deliveryText: z.string().max(300).nullable(), error: z.string().max(500).nullish() }),
]);

/** Zapis jednego odczytu (dalsza walidacja i kontrola dostępu do konta w akcjach). */
export async function POST(req: Request) {
  try {
    const b = await readJson(req, Body);
    const r = 'sourceId' in b ? await saveSourceRead(b.sourceId, b) : 'offerId' in b ? await saveOfferAmazonRead(b) : await saveAmazonDelivery(b);
    return Response.json(r);
  } catch (e) {
    return errorResponse(e);
  }
}
