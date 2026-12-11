import type { Metadata } from 'next';
import Link from 'next/link';
import { getWorkspace } from '@/lib/accounts';
import { ALERT_SORTS, ALERT_TYPES, filterAlerts, type AlertFilter, type AlertType } from '@/lib/alerts';
import { loadAlerts } from '@/lib/alertsServer';
import { EmptyState, Pill } from '@/components/common';
import { AutoSubmit } from '@/components/AutoSubmit';

export const metadata: Metadata = { title: 'Alerty' };

const select = 'h-9 rounded-lg border border-input bg-background px-3 text-sm';

export default async function AlertsPage({ searchParams }: { searchParams: Promise<AlertFilter> }) {
  const { current } = await getWorkspace();
  if (!current) return <EmptyState title="Brak konta Allegro" />;
  const filter = await searchParams;
  const all = await loadAlerts(current.id);
  const rows = filterAlerts(all, filter);
  const counts = new Map<AlertType, number>();
  for (const a of all) counts.set(a.type, (counts.get(a.type) ?? 0) + 1);
  const web = current.environment === 'sandbox' ? 'https://allegro.pl.allegrosandbox.pl' : 'https://allegro.pl';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-4xl font-bold tracking-tight">Alerty — {current.name}</h1>
        <p className="mt-1 text-muted-foreground">Błędy publikacji, marża, terminy dostawy z amazon.pl i zmiany czasu wysyłki w Allegro (ostatnie 30 dni).</p>
      </div>
      <section className="overflow-hidden rounded-2xl border bg-card shadow-xs">
        <form key={`${filter.type ?? ''}|${filter.sort ?? ''}`} className="flex flex-wrap items-center gap-2 p-5">
          <AutoSubmit name="type" defaultValue={filter.type ?? ''} label="Typ alertu" className={select}
            options={[['', `Wszystkie typy (${all.length})`], ...Object.entries(ALERT_TYPES).map(([k, v]) => [k, `${v.label} (${counts.get(k as AlertType) ?? 0})`] as [string, string])]} />
          <AutoSubmit name="sort" defaultValue={filter.sort ?? ''} label="Sortowanie" className={select} options={ALERT_SORTS} />
          <p className="ml-auto text-sm text-muted-foreground">Pokazano {rows.length} z {all.length}</p>
        </form>
        {rows.length ? (
          <ul className="divide-y border-t">
            {rows.map((a) => {
              const t = ALERT_TYPES[a.type];
              return (
                <li key={a.id} className="flex flex-wrap items-start gap-3 px-5 py-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Pill tone={t.tone}>{t.label}</Pill>
                      <span className="font-medium">{a.title}</span>
                    </div>
                    <p className="text-sm text-muted-foreground">{a.message}</p>
                    <p className="text-xs text-muted-foreground">
                      {new Date(a.at).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' })}
                      {a.offerId && <> · <a href={`${web}/oferta/${a.offerId}`} target="_blank" rel="noreferrer" className="hover:underline">AL {a.offerId}</a></>}
                    </p>
                  </div>
                  {a.draftId && <Link href={`/lister?draft=${a.draftId}`} className="text-sm underline">Otwórz szkic</Link>}
                </li>
              );
            })}
          </ul>
        ) : <p className="border-t p-8 text-center text-sm text-muted-foreground">Brak alertów{filter.type ? ' tego typu' : ''}.</p>}
      </section>
    </div>
  );
}
