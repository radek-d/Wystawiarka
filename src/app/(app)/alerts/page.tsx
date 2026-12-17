import type { Metadata } from 'next';
import { getWorkspace } from '@/lib/accounts';
import { ACTION_FILTER, ALERT_SORTS, ALERT_TYPES, filterAlerts, needsAction, type AlertFilter, type AlertType } from '@/lib/alerts';
import { loadAlerts } from '@/lib/alertsServer';
import { supabaseServer } from '@/lib/supabase';
import { EmptyState } from '@/components/common';
import { AutoSubmit } from '@/components/AutoSubmit';
import { AlertsList } from './AlertsList';

export const metadata: Metadata = { title: 'Alerty' };

const select = 'h-9 rounded-lg border border-input bg-background px-3 text-sm';

export default async function AlertsPage({ searchParams }: { searchParams: Promise<AlertFilter> }) {
  const ws = await getWorkspace();
  const filter = await searchParams;
  if (filter.offer && !/^\d{8,14}$/.test(filter.offer)) filter.offer = undefined;
  // Alerty jednej oferty pokazujemy na jej koncie, bez zmiany konta wybranego w przełączniku (RLS: tylko konta tej osoby).
  const offerAccount = filter.offer ? (await (await supabaseServer()).from('offers').select('allegro_account_id').eq('allegro_offer_id', filter.offer).maybeSingle()).data?.allegro_account_id : null;
  const current = ws.accounts.find((a) => a.id === offerAccount) ?? ws.current;
  if (!current) return <EmptyState title="Brak konta Allegro" />;
  const all = await loadAlerts(current.id).catch((e) => { console.error(e instanceof Error ? e.message : e); return null; });
  if (!all) return <EmptyState title="Nie udało się wczytać alertów">Strona spróbuje ponownie sama w ciągu 2 minut.</EmptyState>;
  const rows = filterAlerts(all, filter);
  const unread = all.filter((a) => !a.read).length;
  const counts = new Map<AlertType, number>();
  for (const a of all) counts.set(a.type, (counts.get(a.type) ?? 0) + 1);
  const web = current.environment === 'sandbox' ? 'https://allegro.pl.allegrosandbox.pl' : 'https://allegro.pl';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-4xl font-bold tracking-tight">Alerty — {current.name}</h1>
        <p className="mt-1 text-muted-foreground">Ceny i czas wysyłki do zatwierdzenia, błędy publikacji, dostawy z amazon.pl i zmiany w Allegro (ostatnie 30 dni). Stan przeczytania jest osobny dla każdej osoby.</p>
      </div>
      <section className="overflow-hidden rounded-2xl border bg-card shadow-xs">
        <form key={`${filter.state ?? ''}|${filter.type ?? ''}|${filter.sort ?? ''}`} className="flex flex-wrap items-center gap-2 p-5">
          {filter.offer && <><input type="hidden" name="offer" value={filter.offer} /><span className="text-sm">Oferta AL {filter.offer} · <a href="/alerts" className="underline">pokaż wszystkie</a></span></>}
          <AutoSubmit name="type" defaultValue={filter.type ?? ''} label="Typ alertu" className={select}
            options={[['', `Wszystkie typy (${all.length})`], [ACTION_FILTER, `Wymaga akcji (${all.filter(needsAction).length})`], ...Object.entries(ALERT_TYPES).map(([k, v]) => [k, `${v.label} (${counts.get(k as AlertType) ?? 0})`] as [string, string])]} />
          <AutoSubmit name="state" defaultValue={filter.state ?? ''} label="Stan odczytu" className={select}
            options={[['', `Przeczytane i nieprzeczytane (${all.length})`], ['unread', `Nieprzeczytane (${unread})`], ['read', `Przeczytane (${all.length - unread})`]]} />
          <AutoSubmit name="sort" defaultValue={filter.sort ?? ''} label="Sortowanie" className={select} options={ALERT_SORTS} />
          <p className="ml-auto text-sm text-muted-foreground">Pokazano {rows.length} z {all.length}</p>
        </form>
        {rows.length ? (
          <AlertsList key={`${current.id}|${filter.state ?? ''}|${filter.type ?? ''}`} rows={rows} accountId={current.id} web={web} />
        ) : <p className="border-t p-8 text-center text-sm text-muted-foreground">{filter.type || filter.state ? 'Brak alertów dla wybranych filtrów.' : 'Brak alertów.'}</p>}
      </section>
    </div>
  );
}
