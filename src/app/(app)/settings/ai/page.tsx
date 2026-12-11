import type { Metadata } from 'next';
import { chatgptConfig, MANAGE_USAGE_URL } from '@/lib/chatgptClient';
import { supabaseServer } from '@/lib/supabase';
import { Pill } from '@/components/common';
import { Button, buttonVariants } from '@/components/ui/button';
import { LocalHelperCard } from './LocalHelperCard';
import { InstallLinks } from '@/components/InstallLinks';

export const metadata: Metadata = { title: 'Generowanie ofert' };

type Conn = { status: string; plan_usage: boolean; email: string | null; last_error: string | null; connected_at: string };

function sanitizeQueryMessage(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback;
  const cleaned = raw.replace(/https?:\/\/\S+/gi, '').replace(/\s+/g, ' ').trim().slice(0, 160);
  return cleaned || fallback;
}

export default async function AiSettingsPage({ searchParams }: { searchParams: Promise<{ oauth?: string; message?: string; disconnected?: string }> }) {
  const q = await searchParams;
  const sb = await supabaseServer();
  const { data } = await sb.rpc('chatgpt_connection_status');
  const conn = (data as Conn[] | null)?.[0] ?? null;
  const configured = !!chatgptConfig();
  const ready = conn?.status === 'connected' && conn.plan_usage;
  const pill = !conn ? { tone: 'warn' as const, label: 'Niepołączone' }
    : conn.status === 'expired' ? { tone: 'bad' as const, label: 'Połączenie wygasło' }
    : conn.status === 'error' ? { tone: 'bad' as const, label: 'Błąd połączenia' }
    : !conn.plan_usage ? { tone: 'warn' as const, label: 'Brak zgody na użycie planu' }
    : { tone: 'ok' as const, label: 'Połączone' };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Generowanie ofert</h1>
        <p className="text-sm text-muted-foreground">Połącz własne konto ChatGPT, aby generować treść ofert z limitu Twojego planu. Logowanie do panelu i uprawnienia pozostają bez zmian.</p>
      </div>
      {q.oauth === 'ok' && <p role="status" className="rounded-md border border-ok/30 bg-ok-soft p-2 text-sm text-ok">Konto ChatGPT połączone. Możesz używać „Generuj z ChatGPT” w kreatorze.</p>}
      {q.oauth === 'no_plan' && <p role="alert" className="rounded-md border border-warn/30 bg-warn-soft p-2 text-sm text-warn">Konto połączone, ale bez zgody na korzystanie z planu ChatGPT. Połącz ponownie i zaakceptuj użycie planu.</p>}
      {q.oauth === 'error' && <p role="alert" className="rounded-md border border-bad/30 bg-bad-soft p-2 text-sm text-bad">{sanitizeQueryMessage(q.message, 'Nie udało się połączyć konta ChatGPT')}</p>}
      {q.disconnected === 'ok' && <p role="status" className="rounded-md border p-2 text-sm">Konto ChatGPT odłączone, a dostęp aplikacji unieważniony w OpenAI.</p>}
      {q.disconnected === 'local' && <p role="status" className="rounded-md border border-warn/30 bg-warn-soft p-2 text-sm text-warn">Konto odłączone w Wystawiarce. Nie udało się potwierdzić unieważnienia w OpenAI — możesz usunąć aplikację w ustawieniach ChatGPT.</p>}

      <section className="space-y-3 rounded-xl border bg-background p-4" aria-labelledby="chatgpt-h">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="chatgpt-h" className="mr-auto font-medium">Konto ChatGPT w Wystawiarce (online)</h2>
          <Pill tone={pill.tone}>{pill.label}</Pill>
        </div>
        {conn?.email && <p className="text-sm">Połączone konto: <b>{conn.email}</b> · od {new Date(conn.connected_at).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' })}</p>}
        {conn?.last_error && <p className="text-sm text-bad">{conn.last_error}</p>}
        {ready && (
          <p className="text-sm text-muted-foreground">
            Using ChatGPT plan — generowanie zużywa limit Twojego planu ChatGPT.{' '}
            <a href={MANAGE_USAGE_URL} target="_blank" rel="noreferrer" className="underline">Zarządzaj limitem (Manage usage)</a>
          </p>
        )}
        {!configured ? (
          <p className="rounded-md border border-warn/30 bg-warn-soft p-2 text-sm text-warn">
            Łączenie online jest niedostępne: aplikacja Wystawiarka czeka na zatwierdzenie przez OpenAI (administrator ustawia OPENAI_OAUTH_CLIENT_ID). Do tego czasu używaj pomocnika ChatGPT poniżej albo trybu „Kopiuj prompt do Claude Chat”.
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            <a href="/api/openai/oauth" className={buttonVariants({ variant: ready ? 'outline' : 'default' })}>
              {conn ? 'Połącz ponownie z ChatGPT' : 'Połącz konto ChatGPT'}
            </a>
            {conn && (
              <form action="/api/openai/disconnect" method="post">
                <Button type="submit" variant="ghost">Odłącz</Button>
              </form>
            )}
          </div>
        )}
        <p className="text-xs text-muted-foreground">Po kliknięciu otworzy się oficjalny ekran logowania OpenAI. Treść wygenerowana przez ChatGPT trafia do edytowalnych pól szkicu — sprawdź ją przed publikacją.</p>
      </section>
      {!ready && <LocalHelperCard />}
      <InstallLinks />
    </div>
  );
}
