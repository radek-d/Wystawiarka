import type { Metadata } from 'next';
import Link from 'next/link';
import { getWorkspace } from '@/lib/accounts';
import { supabaseServer } from '@/lib/supabase';
import { DraftStatus, EmptyState } from '@/components/common';
import { buttonVariants } from '@/components/ui/button';

export const metadata: Metadata = { title: 'Pulpit' };

const REASON: Record<string, string> = {
  PENDING_APPROVAL: 'Czeka na decyzję', NEEDS_FIX: 'Zwrócony do poprawy', ERROR: 'Błąd operacji w Allegro', UNCERTAIN: 'Niepewny wynik w Allegro',
  DRAFT: 'Szkic w edycji', APPROVED: 'Zaakceptowany, oferta nie została utworzona', CREATING: 'Allegro przetwarza ofertę',
};

/** Kolejka „Wymaga Twojej uwagi” (pierwsza wersja: sprawy ze szkiców; alerty marży dojdą w etapie synchronizacji). */
export default async function Dashboard() {
  const { current } = await getWorkspace();
  if (!current) return <EmptyState title="Brak konta Allegro">Poproś administratora o dostęp do konta Mikiseller lub Tomify.</EmptyState>;
  const sb = await supabaseServer();
  const { data: drafts } = await sb.from('drafts')
    .select('id, status, title, last_error, updated_at, category_confirmed, profiles!drafts_created_by_fkey(full_name, email)')
    .eq('allegro_account_id', current.id).in('status', Object.keys(REASON)).order('updated_at', { ascending: false }).limit(50);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="text-2xl font-semibold">Pulpit — {current.name}</h1>
          <p className="text-sm text-muted-foreground">Sprawy wymagające działania na koncie {current.name}, od najnowszych.</p>
        </div>
        <Link href="/lister" className={buttonVariants()}>Nowa oferta</Link>
      </div>
      <section aria-labelledby="att-h" className="space-y-2">
        <h2 id="att-h" className="font-medium">Wymaga Twojej uwagi</h2>
        {!drafts?.length ? <EmptyState title="Nic nie czeka na działanie" /> : (
          <ul className="divide-y rounded-xl border bg-background">
            {drafts.map((d) => {
              const who = d.profiles as unknown as { full_name: string | null; email: string | null } | null;
              return (
                <li key={d.id} className="flex flex-wrap items-center gap-3 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{d.title || 'Szkic bez tytułu'}</p>
                    <p className="text-xs text-muted-foreground">
                      {REASON[d.status]}{d.last_error && `: ${d.last_error}`} · {current.name} · {who?.full_name || who?.email || '—'} · {new Date(d.updated_at).toLocaleString('pl-PL')}
                    </p>
                  </div>
                  <DraftStatus status={d.status} />
                  <Link href={d.status === 'PENDING_APPROVAL' || d.status === 'APPROVED' || d.status === 'CREATING' || d.status === 'UNCERTAIN' ? '/drafts' : `/lister?draft=${d.id}`}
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
