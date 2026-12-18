// Linki Amazon ofert dla wtyczki na stronie zamówień Allegro: ?ids=<numery ofert po przecinku>. RLS ogranicza wynik do kont zalogowanej osoby.
// Wynik: links: numer oferty → link albo null (oferta jest w Wystawiarce, ale bez linku); numeru spoza Wystawiarki nie ma w wyniku.
// info: numer oferty → { row: id oferty w Wystawiarce, allegro: status i czas wysyłki, amazon: ostatni odczyt amazon.pl, alerts: sprawy czekające na decyzję }.
import { z } from 'zod';
import { ALERT_TYPES, needsAction } from '@/lib/alerts';
import { loadAlerts } from '@/lib/alertsServer';
import { handlingLabel } from '@/lib/amazonDelivery';
import { normalizeSourceUrl } from '@/lib/shopSource';
import { amazonReadState } from '@/lib/priceRules';
import { errorResponse, HttpError, requireSession, supabaseAdmin, supabaseServer } from '@/lib/supabase';

const Ids = z.array(z.string().regex(/^\d{8,14}$/)).min(1).max(100);

export async function GET(req: Request) {
  try {
    await requireSession();
    const ids = Ids.safeParse(new URL(req.url).searchParams.get('ids')?.split(','));
    if (!ids.success) throw new HttpError(400, 'Nieprawidłowe numery ofert');
    const sb = await supabaseServer();
    const { data, error } = await sb.from('offers').select('id, allegro_account_id, allegro_offer_id, amazon_url, status, handling_time, offer_amazon(delivery_date, price_read_at, checked_at, error)').in('allegro_offer_id', ids.data);
    if (error) throw new Error(`offers: ${error.message}`);
    // Alerty liczone tak jak w Alertach, tylko dla kont tych ofert; błąd alertów nie blokuje linków.
    const found = new Set(data.map((o) => o.allegro_offer_id));
    const alerts = (await Promise.all([...new Set(data.map((o) => o.allegro_account_id))].map((a) => loadAlerts(a).catch(() => [])))).flat()
      .filter((a) => needsAction(a) && a.offerId && found.has(a.offerId));
    const info = data.map((o) => {
      const read = [o.offer_amazon].flat()[0];
      return [o.allegro_offer_id, {
        row: o.id,
        alerts: alerts.filter((a) => a.offerId === o.allegro_offer_id).map((a) => ({ label: ALERT_TYPES[a.type].label, message: a.message.slice(0, 300), suggested: a.price?.suggested ?? null })),
        allegro: { status: o.status, handling: o.handling_time ? handlingLabel(o.handling_time) : null },
        amazon: o.amazon_url && read ? amazonReadState(read) : null,
      }];
    });
    return Response.json({ links: Object.fromEntries(data.map((o) => [o.allegro_offer_id, o.amazon_url])), info: Object.fromEntries(info) });
  } catch (e) {
    return errorResponse(e);
  }
}

const Save = z.object({ id: z.string().regex(/^\d{8,14}$/), url: z.string().max(2000) });

/** Dopisanie linku do produktu (Amazon albo inny sklep, D32) do oferty bez linku (tylko w Wystawiarce, nic nie idzie do Allegro). Istniejący link zmienia się w rejestrze ofert. */
export async function POST(req: Request) {
  try {
    await requireSession();
    const body = Save.safeParse(await req.json().catch(() => null));
    if (!body.success) throw new HttpError(400, 'Nieprawidłowe dane');
    const link = normalizeSourceUrl(body.data.url);
    if (!link) throw new HttpError(400, 'Nieprawidłowy link — wklej link https do strony produktu (Amazon z /dp/ i ASIN, Empik, Media Expert, Allegro lub inny sklep).');
    // Odczyt przez RLS: tylko oferty kont tej osoby.
    const { data: row } = await (await supabaseServer()).from('offers').select('id, amazon_url').eq('allegro_offer_id', body.data.id).maybeSingle();
    if (!row) throw new HttpError(404, 'Tej oferty nie ma w Wystawiarce albo nie masz dostępu do jej konta.');
    if (row.amazon_url) throw new HttpError(409, 'Oferta ma już link do produktu. Zmienisz go w rejestrze ofert.');
    const { data: saved, error } = await supabaseAdmin().from('offers').update({ amazon_url: link.url, updated_at: new Date().toISOString() }).eq('id', row.id).is('amazon_url', null).select('id');
    if (error) throw new Error(`offers: ${error.message}`);
    if (!saved?.length) throw new HttpError(409, 'Ktoś właśnie dopisał link do tej oferty. Odśwież stronę.');
    return Response.json({ ok: true, url: link.url });
  } catch (e) {
    return errorResponse(e);
  }
}
