'use client';
// Stan lokalnego pomocnika ChatGPT: uruchomienie, połączenie konta, odłączenie.
import { useState } from 'react';
import { toast } from 'sonner';
import { Pill } from '@/components/common';
import { Button } from '@/components/ui/button';
import { helperLogin, helperLogout, useHelperStatus } from '@/components/chatgptHelper';
import { ApiError } from '@/lib/clientApi';

export function LocalHelperCard() {
  const { status, refresh } = useHelperStatus();
  const [busy, setBusy] = useState(false);
  const pill = status.state === 'checking' ? { tone: 'neutral' as const, label: 'Sprawdzanie…' }
    : status.state === 'offline' ? { tone: 'warn' as const, label: 'Pomocnik nie działa' }
    : status.state === 'origin_blocked' ? { tone: 'warn' as const, label: 'Strona niedozwolona w pomocniku' }
    : status.state === 'disconnected' ? { tone: 'warn' as const, label: 'Niepołączone' }
    : !status.planUsage ? { tone: 'warn' as const, label: 'Brak zgody na użycie planu' }
    : { tone: 'ok' as const, label: 'Połączone' };

  async function login() {
    try {
      await helperLogin();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Nie udało się rozpocząć logowania');
    }
  }

  async function disconnect() {
    setBusy(true);
    try {
      await helperLogout();
      toast.success('Odłączono konto ChatGPT w pomocniku');
      await refresh();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Nie udało się odłączyć');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-xl border bg-background p-4" aria-labelledby="helper-h">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="helper-h" className="mr-auto font-medium">Pomocnik ChatGPT na tym komputerze</h2>
        <Pill tone={pill.tone}>{pill.label}</Pill>
      </div>
      <p className="text-sm text-muted-foreground">
        Pomocnik loguje Cię kontem ChatGPT i generuje treść z limitu Twojego planu. Tokeny zostają na tym komputerze — nie trafiają na serwer Wystawiarki.
      </p>

      {status.state === 'offline' && (
        <div className="space-y-2 rounded-md border border-warn/30 bg-warn-soft p-3 text-sm">
          <p>Uruchom pomocnika w folderze Wystawiarki (wymaga Node.js 24 lub nowszego) i zostaw okno otwarte:</p>
          <pre className="rounded bg-background p-2 font-mono text-xs">npm run chatgpt-helper</pre>
          <Button size="sm" variant="outline" onClick={refresh}>Sprawdź ponownie</Button>
        </div>
      )}
      {status.state === 'origin_blocked' && (
        <div className="space-y-2 rounded-md border border-warn/30 bg-warn-soft p-3 text-sm">
          <p>{status.message}</p>
          <Button size="sm" variant="outline" onClick={refresh}>Sprawdź ponownie</Button>
        </div>
      )}
      {status.state === 'connected' && (
        <p className="text-sm">
          Połączone konto: <b>{status.email ?? 'ChatGPT'}</b> · Using ChatGPT plan ·{' '}
          <a href={status.manageUsageUrl} target="_blank" rel="noreferrer" className="underline">Zarządzaj limitem (Manage usage)</a>
        </p>
      )}
      {(status.state === 'disconnected' || status.state === 'connected') && (
        <div className="flex flex-wrap gap-2">
          <Button variant={status.state === 'connected' && status.planUsage ? 'outline' : 'default'} onClick={login}>
            {status.state === 'connected' ? 'Połącz ponownie z ChatGPT' : 'Połącz konto ChatGPT'}
          </Button>
          {status.state === 'connected' && <Button variant="ghost" onClick={disconnect} disabled={busy}>Odłącz</Button>}
        </div>
      )}
      <p className="text-xs text-muted-foreground">Logowanie otworzy się w nowej karcie na oficjalnym ekranie OpenAI. Po zgodzie wróć do tej karty — stan odświeży się sam.</p>
    </section>
  );
}
