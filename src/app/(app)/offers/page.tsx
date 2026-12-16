import type { Metadata } from 'next';
import Link from 'next/link';
import { Archive, Plus } from 'lucide-react';
import { getWorkspace } from '@/lib/accounts';
import { categoryMargins, filterOffers, loadOffers, soldReadAt } from '@/lib/offers';
import { EmptyState } from '@/components/common';
import { OfferFilters, OffersTable } from '@/components/OffersTable';
import { buttonVariants } from '@/components/ui/button';
import { ImportButton, RefreshAmazonButton } from './OfferActions';

export const maxDuration = 60;
export const metadata: Metadata = { title: 'Oferty' };

/** Z czego wybrano pokazane wiersze: sortowanie obejmuje całe konto, nie tylko wczytane oferty. */
const SCOPE: Record<string, string> = {
  sold: 'najlepiej sprzedające się z całego konta', name: 'alfabetycznie z całego konta', margin: 'najniższa marża spośród ofert z kosztem Amazon',
};

export default async function OffersPage({ searchParams }: { searchParams: Promise<{ q?: string; cat?: string; status?: string; sort?: string; limit?: string }> }) {
  const { current, session } = await getWorkspace();
  if (!current) return <EmptyState title="Brak konta Allegro" />;
  const filter = await searchParams;
  // Przy pierwszym w historii odczycie sprzedaży konta liczby sztuk widać od następnego wejścia.
  const [soldAt, offers] = await Promise.all([soldReadAt(current.id), loadOffers(current.id, filter)]);
  const rows = filterOffers(offers, filter);
  const web = current.environment === 'sandbox' ? 'https://allegro.pl.allegrosandbox.pl' : 'https://allegro.pl';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="text-4xl font-bold tracking-tight">Oferty</h1>
          <p className="mt-1 text-muted-foreground">Rejestr ofert konta {current.name} z powiązaniem do źródła Amazon.</p>
        </div>
        <RefreshAmazonButton accountId={current.id} accountName={current.name} />
        {session.fullAccess && <Link href="/offers/archive" className={buttonVariants({ size: 'lg', variant: 'outline' })}><Archive className="size-4" /> Archiwum</Link>}
        {session.fullAccess && <ImportButton accountId={current.id} accountName={current.name} />}
        <Link href="/lister" className={buttonVariants({ size: 'lg' })}><Plus className="size-4" /> Dodaj ofertę</Link>
      </div>
      <section className="overflow-hidden rounded-2xl border bg-card shadow-xs">
        <div className="space-y-3 p-5">
          <p className="text-sm text-muted-foreground">
            Pokazano {rows.length} z {offers.total ?? offers.length}
            {SCOPE[filter.sort ?? ''] ? ` · ${SCOPE[filter.sort ?? '']}` : !filter.q && ' · najnowsze oferty; pozostałe wyszukasz po nazwie lub numerze'}
            {' · '}{soldAt ? `sprzedaż z ostatnich 30 dni według Allegro, odczyt ${new Date(soldAt).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw', dateStyle: 'short', timeStyle: 'short' })}` : 'nie udało się odczytać sprzedaży z Allegro'}
          </p>
          <OfferFilters categories={categoryMargins(offers).map((c) => c.name)} value={filter} />
        </div>
        {rows.length ? <OffersTable rows={rows} web={web} soldKnown={!!soldAt} remove={session.fullAccess ? { accountName: current.name } : undefined} edit={{ accountName: current.name }} /> : (
          <p className="border-t p-8 text-center text-sm text-muted-foreground">
            {filter.q ? 'Brak ofert dla wybranych filtrów.' : 'Brak ofert na tym koncie. Zaimportuj asortyment z Allegro albo dodaj ofertę.'}
          </p>
        )}
      </section>
    </div>
  );
}
