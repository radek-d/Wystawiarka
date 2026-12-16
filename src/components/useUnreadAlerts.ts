'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { api } from '@/lib/clientApi';

/** Zdarzenie okna po zmianie stanu odczytu: licznik w menu odświeża się od razu. */
export const ALERTS_CHANGED = 'wystawiarka-alerty';
const REFRESH_MS = 2 * 60_000;
/** Tabele, których zmiana może dać nowy alert (publikacja supabase_realtime, migracja alerts_live). */
const LIVE_TABLES = ['offer_amazon', 'draft_delivery', 'price_proposals', 'allegro_operations', 'allegro_sync_state'];

/**
 * Nieprzeczytane alerty wybranego konta; null, dopóki nie ma odpowiedzi dla tego konta.
 * Po zmianie w bazie odświeża licznik i otwartą listę alertów, bez przeładowania strony.
 */
export function useUnreadAlerts(accountId: string | undefined): number | null {
  const router = useRouter();
  const [state, setState] = useState<{ accountId: string; unread: number } | null>(null);
  useEffect(() => {
    if (!accountId) return;
    let stale = false;
    const load = () => {
      if (document.hidden) return;
      api<{ unread: number }>(`/api/alerts/unread?account=${accountId}`).then((r) => { if (!stale) setState({ accountId, unread: r.unread }); }, () => {});
    };
    const live = () => {
      load();
      if (!document.hidden && location.pathname === '/alerts') router.refresh();
    };
    // Jeden odczyt Amazona zapisuje kilka wierszy, więc zbieramy zmiany z 1,5 s w jedno odświeżenie.
    let soon: ReturnType<typeof setTimeout> | undefined;
    const changed = () => { soon ??= setTimeout(() => { soon = undefined; live(); }, 1500); };
    let unsubscribe = () => {};
    // Klient Supabase doczytuje się po wyświetleniu strony, żeby jej nie spowalniał. Bez niego działa sprawdzanie co 2 minuty.
    import('@/lib/supabaseBrowser').then(async ({ supabaseBrowser }) => {
      const sb = supabaseBrowser();
      await sb.realtime.setAuth(); // Bez sesji zalogowanej osoby RLS nie wysłałby żadnej zmiany.
      if (stale) return;
      const channel: RealtimeChannel = sb.channel(`alerts-${accountId}`);
      for (const table of LIVE_TABLES) channel.on('postgres_changes', { event: '*', schema: 'public', table, filter: `allegro_account_id=eq.${accountId}` }, changed);
      channel.subscribe();
      unsubscribe = () => void sb.removeChannel(channel);
    }).catch(() => {});
    load();
    const timer = setInterval(live, REFRESH_MS);
    window.addEventListener(ALERTS_CHANGED, load);
    document.addEventListener('visibilitychange', live);
    return () => { stale = true; unsubscribe(); clearTimeout(soon); clearInterval(timer); window.removeEventListener(ALERTS_CHANGED, load); document.removeEventListener('visibilitychange', live); };
  }, [accountId, router]);
  return state && state.accountId === accountId ? state.unread : null;
}
