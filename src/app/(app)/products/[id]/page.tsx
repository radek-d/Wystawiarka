import type { Metadata } from 'next';
import Link from 'next/link';
import { z } from 'zod';
import { getWorkspace } from '@/lib/accounts';
import { calculate, formatPct, formatPLN, meetsThreshold } from '@/lib/pricingCalculator';
import { priceChanges } from '@/lib/priceHistory';
import { pricingSettings } from '@/lib/pricingServer';
import { allegroImage, safeHttpsUrl } from '@/lib/safeUrl';
import { supabaseServer } from '@/lib/supabase';
import { EmptyState, Pill } from '@/components/common';
import { OFFER_STATUS } from '@/components/OffersTable';
import { PriceButton } from '@/components/PriceChange';
import { AddSource, CardForm, LinkOffer, SourceActions, UnlinkButton } from './CardClient';

export const metadata: Metadata = { title: 'Karta produktu' };

const card = 'rounded-2xl border bg-card p-5 shadow-xs';
const th = 'px-3 py-2 font-medium';
const td = 'px-3 py-2';
const ROLE: Record<string, { label: string; tone: 'ok' | 'info' | 'neutral' }> = {
  primary: { label: 'Główne', tone: 'ok' }, backup: { label: 'Zapasowe', tone: 'info' }, ended: { label: 'Zakończone', tone: 'neutral' },
};
const OP: Record<string, { label: string; tone: 'ok' | 'warn' | 'bad' }> = {
  confirmed: { label: 'Potwierdzona', tone: 'ok' }, failed: { label: 'Nieudana', tone: 'bad' },
  uncertain: { label: 'Wynik nieznany', tone: 'warn' }, sent: { label: 'Wysłana', tone: 'warn' },
};
const when = (iso: string) => new Date(iso).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw', dateStyle: 'short', timeStyle: 'short' });
/** Relacje Supabase przychodzą jako obiekt albo tablica. */
const one = <T,>(x: unknown) => ((Array.isArray(x) ? x[0] : x) ?? null) as T | null;

type Amazon = { price: number | null; price_read_at: string | null; sale_gross: number | null; margin_pct: number | null; profit_net: number | null; commission_gross: number | null };
type Person = { full_name: string | null; email: string | null };

export default async function ProductPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ link?: string }> }) {
  const { session, accounts } = await getWorkspace();
  const [{ id }, { link }] = await Promise.all([params, searchParams]);
  const missing = <EmptyState title="Nie znaleziono karty produktu">Karta nie istnieje. Otwórz ją z rejestru ofert.</EmptyState>;
  if (!z.uuid().safeParse(id).success) return missing;
  const sb = await supabaseServer();
  // Oferty i historia tylko z kont dostępnych dla użytkownika (RLS).
  const [{ data: p }, { data: offers }, { data: sources }, { data: toLink }, settings] = await Promise.all([
    sb.from('products').select('id, name, model, variant, ean, pack_quantity, updated_at').eq('id', id).maybeSingle(),
    sb.from('offers')
      .select('id, allegro_account_id, allegro_offer_id, title, status, price_gross, category_id, image_url, draft_id, archived_at, drafts!offers_draft_id_fkey(category_name), offer_amazon(price, price_read_at, sale_gross, margin_pct, profit_net, commission_gross)')
      .eq('product_id', id),
    sb.from('amazon_sources').select('id, url_normalized, marketplace, asin, role, last_price, price_read_at, last_error').eq('product_id', id),
    link && z.uuid().safeParse(link).success
      ? sb.from('offers').select('id, allegro_account_id, allegro_offer_id, title, status, price_gross').eq('id', link).is('product_id', null).maybeSingle()
      : Promise.resolve({ data: null }),
    pricingSettings(),
  ]);
  if (!p) return missing;
  const ids = (offers ?? []).map((o) => o.id);
  const [{ data: ops }, { data: costs }] = ids.length ? await Promise.all([
    sb.from('allegro_operations').select('id, kind, status, allegro_offer_id, created_at, approvals(scope, profiles:approved_by(full_name, email))')
      .in('allegro_offer_id', (offers ?? []).map((o) => o.allegro_offer_id)).in('kind', ['change_price', 'edit_offer']).order('created_at', { ascending: false }).limit(100),
    sb.from('amazon_price_history').select('id, price, read_at').in('offer_id', ids).order('read_at', { ascending: false }).limit(50),
  ]) : [{ data: [] }, { data: [] }];

  const approval = (x: unknown) => one<{ scope: unknown; profiles: unknown }>(x);
  const history = priceChanges((ops ?? []).map((o) => ({ ...o, scope: approval(o.approvals)?.scope })));
  const who = new Map((ops ?? []).map((o) => {
    const w = one<Person>(approval(o.approvals)?.profiles);
    return [o.id, w?.full_name || w?.email || '—'];
  }));
  const account = (aid: string) => accounts.find((a) => a.id === aid);
  const web = (aid: string) => (account(aid)?.environment === 'sandbox' ? 'https://allegro.pl.allegrosandbox.pl' : 'https://allegro.pl');
  const byNumber = new Map((offers ?? []).map((o) => [o.allegro_offer_id, o]));
  const image = (offers ?? []).find((o) => o.image_url)?.image_url;
  // Porównanie źródeł: ta sama oferta i prowizja, inny koszt zakupu.
  const base = (offers ?? []).map((o) => one<Amazon>(o.offer_amazon)).find((a) => a?.commission_gross != null && a.sale_gross != null);
  const marginWith = (cost: number | null) => (base && cost != null
    ? calculate({ saleGross: Number(base.sale_gross), purchaseGross: cost, commissionGross: Number(base.commission_gross), deliveryFeeGross: settings.deliveryFeeGross })
    : null);
  const order = ['primary', 'backup', 'ended'];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-4">
        {image && (
          // eslint-disable-next-line @next/next/no-img-element -- zdjęcie z serwera Allegro, bez optymalizacji Next
          <img src={allegroImage(image, 's128')!} alt="" className="size-16 rounded-xl border bg-white object-contain" />
        )}
        <div className="min-w-0 flex-1">
          <h1 className="text-3xl font-bold tracking-tight">{p.name}</h1>
          <p className="mt-1 text-muted-foreground">Wspólna karta wariantu dla ofert na kontach Allegro. Zmiany na karcie nie zmieniają ofert w Allegro.</p>
        </div>
      </div>

      <section className={card} aria-labelledby="of-h">
        <h2 id="of-h" className="text-lg font-bold">Oferty tego produktu</h2>
        <div className="my-3 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className={th}>Konto</th><th className={th}>Oferta</th><th className={th}>Status</th><th className={th}>Cena</th>
                <th className={th}>Kategoria</th><th className={th}>Koszt Amazon</th><th className={th}>Marża</th><th className={th}><span className="sr-only">Działania</span></th>
              </tr>
            </thead>
            <tbody>
              {(offers ?? []).map((o) => {
                const a = one<Amazon>(o.offer_amazon);
                const st = OFFER_STATUS[o.status ?? ''] ?? { label: o.status === 'DELETED' ? 'Usunięta' : o.status ?? '—', tone: 'neutral' as const };
                const price = o.price_gross != null ? Number(o.price_gross) : null;
                const margin = a?.margin_pct != null && price != null && Math.abs(Number(a.sale_gross) - price) < 0.005 ? Number(a.margin_pct) : null;
                const good = margin != null && meetsThreshold(price!, { marginPct: margin, profitNet: Number(a!.profit_net) }, settings.thresholds, settings.minProfitNet);
                return (
                  <tr key={o.id} className="border-t">
                    <td className={`${td} font-medium`}>{account(o.allegro_account_id)?.name}</td>
                    <td className={td}>
                      {o.title}
                      <span className="block text-xs text-muted-foreground">
                        <a className="hover:underline" href={`${web(o.allegro_account_id)}/oferta/${o.allegro_offer_id}`} target="_blank" rel="noreferrer">AL {o.allegro_offer_id}</a>
                        {!o.draft_id && ' · stara oferta'}{o.archived_at && ' · w archiwum'}
                      </span>
                    </td>
                    <td className={td}><Pill tone={st.tone}>{st.label}</Pill></td>
                    <td className={`${td} whitespace-nowrap`}>{price != null ? formatPLN(price) : '—'}</td>
                    <td className={td}>{one<{ category_name: string | null }>(o.drafts)?.category_name ?? o.category_id ?? '—'}</td>
                    <td className={`${td} whitespace-nowrap`}>
                      {a?.price != null ? <>{formatPLN(Number(a.price))}<span className="block text-xs text-muted-foreground">{a.price_read_at ? when(a.price_read_at) : 'czeka na odczyt'}</span></> : 'Brak danych'}
                    </td>
                    <td className={`${td} font-semibold whitespace-nowrap ${margin == null ? 'text-muted-foreground' : good ? 'text-ok' : 'text-bad'}`}>{margin != null ? formatPct(margin) : 'Brak danych'}</td>
                    <td className={`${td} text-right whitespace-nowrap`}>
                      {(o.status === 'ACTIVE' || o.status === 'INACTIVE') && <PriceButton offerId={o.id} variant="outline" />}
                      <UnlinkButton productId={p.id} offerId={o.id} label={`${account(o.allegro_account_id)?.name} · AL ${o.allegro_offer_id}`} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!offers?.length && <p className="text-sm text-muted-foreground">Brak ofert na kontach, do których masz dostęp.</p>}
        </div>
        <LinkOffer key={toLink?.id ?? ''} productId={p.id} productName={p.name} initial={toLink ? {
          id: toLink.id, allegroOfferId: toLink.allegro_offer_id, title: toLink.title ?? '', status: toLink.status,
          accountName: account(toLink.allegro_account_id)?.name ?? '—', priceGross: toLink.price_gross != null ? Number(toLink.price_gross) : null,
        } : null} />
      </section>

      <section className={card} aria-labelledby="src-h">
        <h2 id="src-h" className="text-lg font-bold">Źródła Amazon</h2>
        <ul className="my-3 divide-y">
          {[...(sources ?? [])].sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role)).map((s) => {
            const cost = s.last_price != null ? Number(s.last_price) : null;
            const m = marginWith(cost);
            return (
              <li key={s.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                <Pill tone={ROLE[s.role]?.tone}>{ROLE[s.role]?.label ?? s.role}</Pill>
                <div className="min-w-0 flex-1">
                  <a href={safeHttpsUrl(s.url_normalized) ?? undefined} target="_blank" rel="noreferrer" className="font-medium hover:underline">{s.marketplace} · {s.asin}</a>
                  <p className="text-muted-foreground">
                    {cost != null ? `${formatPLN(cost)}${s.price_read_at ? ` · ${when(s.price_read_at)}` : ''}` : 'Brak odczytu ceny'}
                    {m && ` · marża ${formatPct(m.marginPct)}, zarobek ${formatPLN(m.profitNet)} przy cenie ${formatPLN(Number(base!.sale_gross))}`}
                    {s.last_error && <span className="text-warn"> · {s.last_error}</span>}
                  </p>
                </div>
                <SourceActions productId={p.id} offerCount={ids.length} canDecide={session.fullAccess} source={{ id: s.id, url: s.url_normalized, role: s.role, price: cost }} />
              </li>
            );
          })}
          {!sources?.length && <li className="py-3 text-sm text-muted-foreground">Brak linków Amazon na karcie.</li>}
        </ul>
        <AddSource productId={p.id} />
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className={card} aria-labelledby="dt-h">
          <h2 id="dt-h" className="mb-3 text-lg font-bold">Dane wariantu</h2>
          <CardForm key={p.updated_at} id={p.id} saved={{ name: p.name, model: p.model ?? '', variant: p.variant ?? '', ean: p.ean ?? '', packQuantity: p.pack_quantity ?? 1 }} />
        </section>
        <section className={card} aria-labelledby="hi-h">
          <h2 id="hi-h" className="text-lg font-bold">Historia cen</h2>
          <h3 className="mt-3 text-sm font-medium">Allegro</h3>
          <ul className="divide-y text-sm">
            {history.map((h) => {
              const o = byNumber.get(h.allegroOfferId);
              const canRestore = h.status === 'confirmed' && o && (o.status === 'ACTIVE' || o.status === 'INACTIVE') && Math.abs(Number(o.price_gross) - h.from) >= 0.005;
              return (
                <li key={h.id} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="min-w-0 flex-1">
                    {o && account(o.allegro_account_id)?.name}: {formatPLN(h.from)} → <b>{formatPLN(h.to)}</b>
                    <span className="block text-xs text-muted-foreground">{when(h.at)} · {who.get(h.id)}</span>
                  </span>
                  <Pill tone={OP[h.status]?.tone}>{OP[h.status]?.label ?? h.status}</Pill>
                  {canRestore && <PriceButton offerId={o.id} initialPrice={h.from} variant="ghost" label={`Przywróć ${formatPLN(h.from)}`} />}
                </li>
              );
            })}
            {!history.length && <li className="py-2 text-muted-foreground">Brak zmian ceny wykonanych w Wystawiarce.</li>}
          </ul>
          <h3 className="mt-4 text-sm font-medium">Koszt zakupu (Amazon)</h3>
          <ul className="divide-y text-sm">
            {(costs ?? []).map((c) => <li key={c.id} className="flex justify-between py-2"><span>{formatPLN(Number(c.price))}</span><span className="text-muted-foreground">{when(c.read_at)}</span></li>)}
            {!costs?.length && <li className="py-2 text-muted-foreground">Brak zapisanych odczytów.</li>}
          </ul>
        </section>
      </div>
      <Link href="/offers" className="text-sm underline">Wróć do rejestru ofert</Link>
    </div>
  );
}
