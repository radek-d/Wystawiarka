import type { Metadata } from 'next';
import Link from 'next/link';
import { AlertTriangle, Link2Off, Percent, Plus } from 'lucide-react';
import { getWorkspace } from '@/lib/accounts';
import { supabaseServer } from '@/lib/supabase';
import { categoryMargins, filterOffers, loadOffers } from '@/lib/offers';
import { formatPct } from '@/lib/pricingCalculator';
import { warsawMonth } from '@/lib/pricingSchema';
import { DraftStatus, EmptyState } from '@/components/common';
import { OfferFilters, OffersTable } from '@/components/OffersTable';
import { buttonVariants } from '@/components/ui/button';

export const metadata: Metadata = { title: 'Przegląd' };

const REASON: Record<string, string> = {
  PENDING_APPROVAL: 'Czeka na decyzję', NEEDS_FIX: 'Zwrócony do poprawy', ERROR: 'Błąd operacji w Allegro', UNCERTAIN: 'Niepewny wynik w Allegro',
  DRAFT: 'Szkic w edycji', APPROVED: 'Zaakceptowany, oferta nie została utworzona', CREATING: 'Allegro przetwarza ofertę',
};

const card = 'rounded-2xl border bg-card p-5 shadow-xs';

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ q?: string; cat?: string; status?: string; sort?: string }> }) {
  const { current } = await getWorkspace();
  if (!current) return <EmptyState title="Brak konta Allegro">Poproś administratora o dostęp do konta Mikiseller lub Tomify.</EmptyState>;
  const filter = await searchParams;
  const sb = await supabaseServer();
  const month = warsawMonth();
  const [offers, { data: drafts }, { data: goal }, { count: created }] = await Promise.all([
    loadOffers(current.id, { own: true }),
    sb.from('drafts')
      .select('id, status, title, last_error, updated_at, profiles!drafts_created_by_fkey(full_name, email)')
      .eq('allegro_account_id', current.id).in('status', Object.keys(REASON)).order('updated_at', { ascending: false }).limit(50),
    sb.from('monthly_goals').select('new_offers').eq('allegro_account_id', current.id).eq('month', month).maybeSingle(),
    // shortcut: początek miesiąca w UTC (przesunięcie 1–2 h względem czasu polskiego); wystarcza do licznika celu.
    sb.from('offers').select('id', { count: 'exact', head: true }).eq('allegro_account_id', current.id).not('draft_id', 'is', null).gte('created_at', month),
  ]);

  const active = offers.filter((o) => o.status === 'ACTIVE').length;
  const noLink = offers.filter((o) => !o.amazonUrl).length;
  const margins = offers.flatMap((o) => (o.marginPct != null ? [o.marginPct] : []));
  const avgMargin = margins.length ? margins.reduce((a, b) => a + b, 0) / margins.length : null;
  const below = offers.filter((o) => o.belowThreshold).length;
  const cats = categoryMargins(offers);
  const maxCat = Math.max(30, ...cats.map((c) => c.avg));
  const filtered = filterOffers(offers, filter);
  const web = current.environment === 'sandbox' ? 'https://allegro.pl.allegrosandbox.pl' : 'https://allegro.pl';

  const kpis = [
    { label: 'Oferty w rejestrze', value: String(offers.length), hint: `Konto ${current.name}: z Wystawiarki i stare z linkiem` },
    { label: 'Aktywne', value: String(active), hint: 'Status ostatnio zapisany' },
    { label: 'Powiązane ze sklepem', value: String(offers.length - noLink), hint: noLink ? `${noLink} bez linku źródłowego` : 'Wszystkie mają link' },
    { label: 'Nowe oferty w tym miesiącu', value: goal ? `${created ?? 0} / ${goal.new_offers}` : String(created ?? 0),
      hint: !goal ? 'Cel ustawisz w Ustawieniach cen' : goal.new_offers ? `${Math.round(((created ?? 0) / goal.new_offers) * 100)}% celu` : 'Cel: 0' },
    { label: 'Średnia marża', value: avgMargin != null ? formatPct(avgMargin) : '—', hint: margins.length ? 'Szacunek wg kalkulatora' : 'Brak danych do wyliczenia' },
  ];
  const checks = [
    { icon: Link2Off, label: 'Brakuje linku do produktu', n: noLink, href: '/offers' },
    { icon: Percent, label: 'Marża poniżej progu', n: below, href: '/?sort=margin#oferty' },
    { icon: AlertTriangle, label: 'Szkice wymagające działania', n: drafts?.length ?? 0, href: '#uwaga' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="text-4xl font-bold tracking-tight">Przegląd ofert</h1>
          <p className="mt-1 text-muted-foreground">Ceny, powiązania Allegro i Amazon oraz rentowność sprzedaży na koncie {current.name}.</p>
        </div>
        <Link href="/lister" className={buttonVariants({ size: 'lg' })}><Plus className="size-4" /> Dodaj ofertę</Link>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {kpis.map((k) => (
          <div key={k.label} className={card}>
            <p className="text-sm text-muted-foreground">{k.label}</p>
            <p className="mt-1 text-4xl font-bold tracking-tight">{k.value}</p>
            <p className="mt-2 text-xs text-muted-foreground">{k.hint}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section className={card} aria-labelledby="cat-h">
          <h2 id="cat-h" className="text-lg font-bold">Rentowność kategorii</h2>
          <p className="text-sm text-muted-foreground">Średnia szacowana marża ofert</p>
          {cats.length === 0 ? <p className="mt-6 text-sm text-muted-foreground">Brak ofert z kalkulacją.</p> : (
            <ul className="mt-4 max-h-52 space-y-3 overflow-y-auto pr-2" tabIndex={0} aria-label="Marża według kategorii">
              {cats.map((c) => (
                <li key={c.name} className="grid grid-cols-[minmax(0,9rem)_1fr_4.5rem] items-center gap-3 text-sm">
                  <span className="truncate">{c.name}</span>
                  <span className="h-2.5 rounded-full bg-muted"><span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(0, (c.avg / maxCat) * 100)}%` }} /></span>
                  <span className="text-right font-semibold">{formatPct(c.avg)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className={card} aria-labelledby="chk-h">
          <h2 id="chk-h" className="text-lg font-bold">Do sprawdzenia</h2>
          <p className="text-sm text-muted-foreground">Oferty i szkice wymagające uwagi</p>
          <ul className="mt-3 divide-y">
            {checks.map((c) => (
              <li key={c.label}>
                <Link href={c.href} className="flex items-center gap-3 py-3 text-sm hover:text-primary">
                  <span className="grid size-8 place-items-center rounded-lg bg-warn-soft text-warn"><c.icon className="size-4" /></span>
                  <span className="flex-1">{c.label}</span>
                  <span className="font-bold">{c.n}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section id="oferty" className="overflow-hidden rounded-2xl border bg-card shadow-xs" aria-labelledby="rec-h">
        <div className="flex flex-wrap items-start gap-3 p-5">
          <div className="mr-auto">
            <h2 id="rec-h" className="text-lg font-bold">Ostatnio aktualizowane</h2>
            <p className="text-sm text-muted-foreground">Pokazano {Math.min(5, filtered.length)} z {filtered.length}</p>
          </div>
          <Link href="/offers" className={buttonVariants({ variant: 'outline' })}>Wszystkie oferty</Link>
          <div className="w-full"><OfferFilters categories={cats.map((c) => c.name)} value={filter} /></div>
        </div>
        {filtered.length ? <OffersTable rows={filtered.slice(0, 5)} web={web} /> : (
          <p className="border-t p-8 text-center text-sm text-muted-foreground">
            {offers.length ? 'Brak ofert dla wybranych filtrów.' : 'Oferty pojawią się po utworzeniu w Allegro lub imporcie asortymentu konta.'}
          </p>
        )}
      </section>

      <section id="uwaga" className={card} aria-labelledby="att-h">
        <h2 id="att-h" className="text-lg font-bold">Wymaga Twojej uwagi</h2>
        <p className="text-sm text-muted-foreground">Szkice na koncie {current.name}, od najnowszych</p>
        {!drafts?.length ? <p className="mt-4 text-sm text-muted-foreground">Nic nie czeka na działanie.</p> : (
          <ul className="mt-3 divide-y">
            {drafts.map((d) => {
              const who = d.profiles as unknown as { full_name: string | null; email: string | null } | null;
              return (
                <li key={d.id} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{d.title || 'Szkic bez tytułu'}</p>
                    <p className="text-xs text-muted-foreground">
                      {REASON[d.status]}{d.last_error && `: ${d.last_error}`} · {current.name} · {who?.full_name || who?.email || '—'} · {new Date(d.updated_at).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' })}
                    </p>
                  </div>
                  <DraftStatus status={d.status} />
                  <Link href={['PENDING_APPROVAL', 'APPROVED', 'CREATING', 'UNCERTAIN'].includes(d.status) ? '/drafts' : `/lister?draft=${d.id}`}
                    className={buttonVariants({ size: 'sm', variant: 'outline' })}>Otwórz</Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
