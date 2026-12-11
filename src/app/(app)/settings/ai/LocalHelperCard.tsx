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
    : status.state === 'origin_blocked' ? { tone: 'warn' as const, label: 'Pomocnik wymaga aktualizacji' }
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
        Pomocnik loguje Cię kontem ChatGPT i pisze opisy ofert z limitu Twojego planu. Dane logowania zostają na Twoim komputerze.
      </p>

      {status.state === 'offline' && (
        <div className="space-y-2 rounded-md border border-warn/30 bg-warn-soft p-3 text-sm">
          <p>Uruchom pomocnika skrótem <b>„Pomocnik ChatGPT - Wystawiarka”</b> na pulpicie i nie zamykaj jego okna. Jeśli nie masz skrótu, zainstaluj pomocnika w sekcji <a href="#instalacja" className="underline">Instalacja</a> poniżej.</p>
          <Button size="sm" variant="outline" onClick={refresh}>Sprawdź ponownie</Button>
        </div>
      )}
      {status.state === 'origin_blocked' && (
        <div className="space-y-2 rounded-md border border-warn/30 bg-warn-soft p-3 text-sm">
          <p>Pomocnik nie współpracuje jeszcze z tą stroną. Zainstaluj go ponownie poleceniem z sekcji <a href="#instalacja" className="underline">Instalacja</a> poniżej.</p>
          <Button size="sm" variant="outline" onClick={refresh}>Sprawdź ponownie</Button>
        </div>
      )}
      {status.state === 'connected' && (
        <p className="text-sm">
          Połączone konto: <b>{status.email ?? 'ChatGPT'}</b> · korzysta z Twojego planu ChatGPT ·{' '}
          <a href={status.manageUsageUrl} target="_blank" rel="noreferrer" className="underline">Sprawdź limit planu</a>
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
