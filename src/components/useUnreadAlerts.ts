'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/clientApi';

/** Zdarzenie okna po zmianie stanu odczytu: licznik w menu odświeża się od razu. */
export const ALERTS_CHANGED = 'wystawiarka-alerty';
const REFRESH_MS = 2 * 60_000;

/** Nieprzeczytane alerty wybranego konta; null, dopóki nie ma odpowiedzi dla tego konta. */
export function useUnreadAlerts(accountId: string | undefined): number | null {
  const [state, setState] = useState<{ accountId: string; unread: number } | null>(null);
  useEffect(() => {
    if (!accountId) return;
    let stale = false;
    const load = () => {
      if (document.hidden) return;
      api<{ unread: number }>(`/api/alerts/unread?account=${accountId}`).then((r) => { if (!stale) setState({ accountId, unread: r.unread }); }, () => {});
    };
    load();
    const timer = setInterval(load, REFRESH_MS);
    window.addEventListener(ALERTS_CHANGED, load);
    document.addEventListener('visibilitychange', load);
    return () => { stale = true; clearInterval(timer); window.removeEventListener(ALERTS_CHANGED, load); document.removeEventListener('visibilitychange', load); };
  }, [accountId]);
  return state && state.accountId === accountId ? state.unread : null;
}
