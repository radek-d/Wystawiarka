import type { Metadata } from 'next';
import Link from 'next/link';
import { getWorkspace } from '@/lib/accounts';
import { supabaseServer } from '@/lib/supabase';
import { EmptyState, Pill } from '@/components/common';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { formatPLN } from '@/lib/pricingCalculator';

export const metadata: Metadata = { title: 'Oferty' };

const STATUS: Record<string, { label: string; tone: 'ok' | 'neutral' | 'warn' }> = {
  ACTIVE: { label: 'Aktywna', tone: 'ok' }, INACTIVE: { label: 'Nieaktywna', tone: 'warn' }, ENDED: { label: 'Zakończona', tone: 'neutral' },
};

export default async function OffersPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { current } = await getWorkspace();
  if (!current) return <EmptyState title="Brak konta Allegro" />;
  const { q } = await searchParams;
  const sb = await supabaseServer();
  let query = sb.from('offers').select('id, allegro_offer_id, title, status, price_gross, amazon_url, draft_id, updated_at')
    .eq('allegro_account_id', current.id).is('archived_at', null).order('updated_at', { ascending: false }).limit(200);
  const term = q?.trim().replace(/[%,()"]/g, '');
  if (term) query = query.or(`title.ilike.%${term}%,allegro_offer_id.eq.${term}`);
  const { data: offers } = await query;
  const web = current.environment === 'sandbox' ? 'https://allegro.pl.allegrosandbox.pl' : 'https://allegro.pl';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="text-2xl font-semibold">Oferty — {current.name}</h1>
          <p className="text-sm text-muted-foreground">Rejestr ofert konta z powiązaniem do źródła Amazon.</p>
        </div>
        <form className="flex gap-2" role="search">
          <Input name="q" defaultValue={q} placeholder="Szukaj po tytule lub numerze" aria-label="Szukaj ofert" className="w-64" />
          <Button type="submit" variant="outline">Szukaj</Button>
        </form>
      </div>
      {!offers?.length ? (
        <EmptyState title={term ? 'Brak wyników' : 'Brak ofert'}>
          {term ? 'Zmień frazę wyszukiwania.' : 'Oferty pojawią się po utworzeniu w Allegro lub imporcie asortymentu konta.'}
        </EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-background">
          <table className="w-full text-sm">
            <thead className="border-b text-left text-xs text-muted-foreground">
              <tr><th className="p-2">Oferta</th><th className="p-2">Stan</th><th className="p-2 text-right">Cena</th><th className="p-2">Amazon</th><th className="p-2">Szkic</th></tr>
            </thead>
            <tbody>
              {offers.map((o) => {
                const s = STATUS[o.status ?? ''] ?? { label: o.status ?? '—', tone: 'neutral' as const };
                return (
                  <tr key={o.id} className="border-b last:border-0">
                    <td className="p-2">
                      <a href={`${web}/oferta/${o.allegro_offer_id}`} target="_blank" rel="noreferrer" className="font-medium hover:underline">{o.title ?? o.allegro_offer_id}</a>
                      <p className="text-xs text-muted-foreground">Nr {o.allegro_offer_id}</p>
                    </td>
                    <td className="p-2"><Pill tone={s.tone}>{s.label}</Pill></td>
                    <td className="p-2 text-right">{o.price_gross != null ? formatPLN(Number(o.price_gross)) : '—'}</td>
                    <td className="p-2">{o.amazon_url ? <a href={o.amazon_url} target="_blank" rel="noreferrer" className="underline">Karta produktu</a> : <span className="text-xs text-warn">Brak linku</span>}</td>
                    <td className="p-2">{o.draft_id ? <Link href={`/lister?draft=${o.draft_id}`} className="underline">Otwórz</Link> : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
