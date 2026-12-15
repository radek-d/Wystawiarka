import type { Metadata } from 'next';
import Link from 'next/link';
import { getWorkspace } from '@/lib/accounts';
import { formatPLN } from '@/lib/pricingCalculator';
import { safeHttpsUrl } from '@/lib/safeUrl';
import { supabaseServer } from '@/lib/supabase';
import { EmptyState, NoAccess, Pill } from '@/components/common';
import { OFFER_STATUS } from '@/components/OffersTable';
import { Button } from '@/components/ui/button';
import { RestoreButton } from './ArchiveActions';

export const metadata: Metadata = { title: 'Archiwum ofert' };

const input = 'h-9 rounded-lg border border-input bg-background px-3 text-sm';
const LIMIT = 200;
const LABELS: Record<string, string> = { ...Object.fromEntries(Object.entries(OFFER_STATUS).map(([k, v]) => [k, v.label])), DELETED: 'Usunięta w Allegro' };
const day = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : '');
/** Początek dnia w Polsce; przesunięcie bierzemy z samej daty, więc działa też po zmianie czasu. */
const warsawDay = (d: string, plus = 0) => {
  const utc = new Date(Date.parse(d) + plus * 86_400_000);
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', hour: '2-digit', hourCycle: 'h23' }).format(utc));
  return new Date(utc.getTime() - hour * 3_600_000).toISOString();
};

export default async function ArchivePage({ searchParams }: { searchParams: Promise<{ q?: string; from?: string; to?: string }> }) {
  const { current, session } = await getWorkspace();
  if (!session.fullAccess) return <NoAccess what="Archiwum ofert" />;
  if (!current) return <EmptyState title="Brak konta Allegro" />;
  const f = await searchParams;
  const [from, to] = [day(f.from), day(f.to)];
  const q = f.q?.trim().slice(0, 120).replace(/[%_,()*"\\]/g, ' ').trim() ?? '';
  let query = (await supabaseServer()).from('offers')
    .select('id, allegro_offer_id, title, status, price_gross, amazon_url, product_id, archived_at, archive_reason, profiles:archived_by(full_name, email)', { count: 'exact' })
    .eq('allegro_account_id', current.id).not('archived_at', 'is', null).order('archived_at', { ascending: false }).limit(LIMIT);
  if (q) query = query.or(`title.ilike.%${q}%,allegro_offer_id.eq.${q.replace(/\D/g, '') || '0'}`);
  if (from) query = query.gte('archived_at', warsawDay(from));
  if (to) query = query.lt('archived_at', warsawDay(to, 1));
  const { data: rows, count, error } = await query;
  const web = current.environment === 'sandbox' ? 'https://allegro.pl.allegrosandbox.pl' : 'https://allegro.pl';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-4xl font-bold tracking-tight">Archiwum — {current.name}</h1>
        <p className="mt-1 text-muted-foreground">Wpisy zdjęte z rejestru z zachowaną historią. Aktywne oferty nadal są synchronizowane i pilnujemy ich marży.</p>
      </div>
      <section className="overflow-hidden rounded-2xl border bg-card shadow-xs">
        <form key={`${q}|${from}|${to}`} role="search" className="flex flex-wrap items-end gap-2 p-5">
          <input name="q" defaultValue={f.q} aria-label="Szukaj w archiwum" placeholder="Nazwa lub numer oferty" className={`${input} min-w-60 flex-1`} />
          <label className="text-xs text-muted-foreground">Od<input type="date" name="from" defaultValue={from} className={`${input} ml-2`} /></label>
          <label className="text-xs text-muted-foreground">Do<input type="date" name="to" defaultValue={to} className={`${input} ml-2`} /></label>
          <Button type="submit" variant="outline">Filtruj</Button>
        </form>
        {error ? <p role="alert" className="border-t p-8 text-center text-sm text-bad">Nie udało się wczytać archiwum. Odśwież stronę.</p> : rows?.length ? (
          <ul className="divide-y border-t">
            {rows.map((o) => {
              const who = o.profiles as unknown as { full_name: string | null; email: string | null } | null;
              const amazon = safeHttpsUrl(o.amazon_url);
              return (
                <li key={o.id} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{o.title ?? o.allegro_offer_id}</p>
                    <p className="text-xs text-muted-foreground">
                      <a href={`${web}/oferta/${o.allegro_offer_id}`} target="_blank" rel="noreferrer" className="hover:underline">AL {o.allegro_offer_id}</a>
                      {amazon && <> · <a href={amazon} target="_blank" rel="noreferrer" className="hover:underline">Amazon</a></>}
                      {o.product_id && <> · <Link href={`/products/${o.product_id}`} className="hover:underline">Karta produktu</Link></>}
                      {o.price_gross != null && ` · ${formatPLN(Number(o.price_gross))}`}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {new Date(o.archived_at!).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' })}{who && ` · ${who.full_name || who.email}`}{o.archive_reason && ` · ${o.archive_reason}`}
                    </p>
                  </div>
                  <Pill tone={OFFER_STATUS[o.status ?? '']?.tone}>{LABELS[o.status ?? ''] ?? 'Stan nieznany'}</Pill>
                  <RestoreButton id={o.id} offerId={o.allegro_offer_id} title={o.title ?? ''} statusLabels={LABELS} />
                </li>
              );
            })}
          </ul>
        ) : <p className="border-t p-8 text-center text-sm text-muted-foreground">{q || from || to ? 'Brak wpisów dla tych filtrów.' : 'Archiwum jest puste.'}</p>}
        {(count ?? 0) > LIMIT && <p className="border-t p-3 text-center text-xs text-muted-foreground">Pokazano {LIMIT} najnowszych z {count}. Zawęź wyszukiwanie.</p>}
      </section>
    </div>
  );
}
