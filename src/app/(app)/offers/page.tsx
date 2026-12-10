import type { Metadata } from 'next';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { getWorkspace } from '@/lib/accounts';
import { categoryMargins, filterOffers, loadOffers } from '@/lib/offers';
import { EmptyState } from '@/components/common';
import { OfferFilters, OffersTable } from '@/components/OffersTable';
import { buttonVariants } from '@/components/ui/button';

export const metadata: Metadata = { title: 'Oferty' };

export default async function OffersPage({ searchParams }: { searchParams: Promise<{ q?: string; cat?: string; status?: string; sort?: string }> }) {
  const { current } = await getWorkspace();
  if (!current) return <EmptyState title="Brak konta Allegro" />;
  const filter = await searchParams;
  const offers = await loadOffers(current.id);
  const rows = filterOffers(offers, filter);
  const web = current.environment === 'sandbox' ? 'https://allegro.pl.allegrosandbox.pl' : 'https://allegro.pl';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="text-4xl font-bold tracking-tight">Oferty</h1>
          <p className="mt-1 text-muted-foreground">Rejestr ofert konta {current.name} z powiązaniem do źródła Amazon.</p>
        </div>
        <Link href="/lister" className={buttonVariants({ size: 'lg' })}><Plus className="size-4" /> Dodaj ofertę</Link>
      </div>
      <section className="overflow-hidden rounded-2xl border bg-card shadow-xs">
        <div className="space-y-3 p-5">
          <p className="text-sm text-muted-foreground">Pokazano {rows.length} z {offers.length}</p>
          <OfferFilters categories={categoryMargins(offers).map((c) => c.name)} value={filter} />
        </div>
        {rows.length ? <OffersTable rows={rows} web={web} /> : (
          <p className="border-t p-8 text-center text-sm text-muted-foreground">
            {offers.length ? 'Brak ofert dla wybranych filtrów.' : 'Oferty pojawią się po utworzeniu w Allegro lub imporcie asortymentu konta.'}
          </p>
        )}
      </section>
    </div>
  );
}
