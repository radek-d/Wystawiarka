// Linki Amazon ofert dla wtyczki na stronie zamówień Allegro: ?ids=<numery ofert po przecinku>. RLS ogranicza wynik do kont zalogowanej osoby.
import { z } from 'zod';
import { errorResponse, HttpError, requireSession, supabaseServer } from '@/lib/supabase';

const Ids = z.array(z.string().regex(/^\d{8,14}$/)).min(1).max(100);

export async function GET(req: Request) {
  try {
    await requireSession();
    const ids = Ids.safeParse(new URL(req.url).searchParams.get('ids')?.split(','));
    if (!ids.success) throw new HttpError(400, 'Nieprawidłowe numery ofert');
    const sb = await supabaseServer();
    const { data, error } = await sb.from('offers').select('allegro_offer_id, amazon_url').in('allegro_offer_id', ids.data).not('amazon_url', 'is', null);
    if (error) throw new Error(`offers: ${error.message}`);
    return Response.json({ links: Object.fromEntries(data.map((o) => [o.allegro_offer_id, o.amazon_url])) });
  } catch (e) {
    return errorResponse(e);
  }
}
