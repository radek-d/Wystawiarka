import type { Metadata } from 'next';
import { getWorkspace } from '@/lib/accounts';
import { supabaseServer } from '@/lib/supabase';
import { EmptyState, Pill } from '@/components/common';
import { buttonVariants } from '@/components/ui/button';
import { DefaultsForm } from './DefaultsForm';

export const metadata: Metadata = { title: 'Ustawienia konta' };

const CONN: Record<string, { label: string; tone: 'ok' | 'warn' | 'bad' | 'neutral' }> = {
  connected: { label: 'Połączone', tone: 'ok' }, expired: { label: 'Autoryzacja wygasła', tone: 'bad' },
  error: { label: 'Błąd połączenia', tone: 'bad' }, disconnected: { label: 'Niepołączone', tone: 'warn' },
};

function sanitizeQueryMessage(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback;
  const cleaned = raw.replace(/https?:\/\/\S+/gi, '').replace(/\s+/g, ' ').trim().slice(0, 160);
  return cleaned || fallback;
}

export default async function DefaultsPage({ searchParams }: { searchParams: Promise<{ oauth?: string; message?: string }> }) {
  const { current, session } = await getWorkspace();
  if (!current) return <EmptyState title="Brak konta Allegro" />;
  const q = await searchParams;
  const sb = await supabaseServer();
  const [{ data: conns }, { data: defaults }] = await Promise.all([
    sb.rpc('allegro_connection_status'),
    sb.from('seller_defaults').select('key, value_id, value_name, updated_at').eq('allegro_account_id', current.id),
  ]);
  const conn = (conns as { allegro_account_id: string; status: string; seller_login: string | null; last_error: string | null; updated_at: string }[] | null)
    ?.find((c) => c.allegro_account_id === current.id);
  const st = CONN[conn?.status ?? 'disconnected'];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Ustawienia konta — {current.name}</h1>
        <p className="text-sm text-muted-foreground">Połączenie z Allegro ({current.environment === 'sandbox' ? 'sandbox' : 'produkcja'}) i wartości domyślne nowych ofert tego konta.</p>
      </div>
      {q.oauth === 'ok' && <p role="status" className="rounded-md border border-ok/30 bg-ok-soft p-2 text-sm text-ok">Konto połączone z Allegro.</p>}
      {q.oauth === 'error' && <p role="alert" className="rounded-md border border-bad/30 bg-bad-soft p-2 text-sm text-bad">{sanitizeQueryMessage(q.message, 'Nie udało się połączyć konta')}</p>}

      <section className="space-y-2 rounded-xl border bg-background p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto font-medium">Połączenie Allegro</h2>
          <Pill tone={st.tone}>{st.label}</Pill>
        </div>
        {conn?.seller_login && <p className="text-sm">Konto sprzedawcy: <b>{conn.seller_login}</b></p>}
        {conn?.last_error && conn.status !== 'connected' && <p className="text-sm text-bad">{conn.last_error}</p>}
        {session.fullAccess ? (
          <a href={`/api/allegro/oauth?account=${current.id}`} className={buttonVariants({ variant: conn?.status === 'connected' ? 'outline' : 'default' })}>
            {conn?.status === 'connected' ? 'Połącz ponownie' : `Połącz konto ${current.name}`}
          </a>
        ) : conn?.status !== 'connected' && <p className="text-sm text-muted-foreground">Połączenie konta może wykonać szefostwo lub administrator.</p>}
      </section>

      {conn?.status === 'connected'
        ? <DefaultsForm accountId={current.id} accountName={current.name} saved={defaults ?? []} canEdit={session.fullAccess} />
        : <EmptyState title="Wartości domyślne">Po połączeniu konta wczytamy z Allegro cenniki dostawy, warunki zwrotów, rękojmię i dane GPSR.</EmptyState>}
    </div>
  );
}
