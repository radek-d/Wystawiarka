'use client';

import { useEffect } from 'react';
import { importViaExtension, isExtensionReady, pingExtension } from '@/lib/extensionBridge';
import { dueDeliveryChecks, saveAmazonDelivery } from '@/app/(app)/drafts/actions';

const EVERY_MS = 15 * 60_000;
const LOCK = 'wystawiarka-delivery-refresh';

/**
 * Gdy Wystawiarka jest otwarta, a wtyczka aktywna, co 15 minut sprawdza w tle terminy dostawy z amazon.pl
 * (po kilka ofert, każda najwyżej co 6 h) i zapisuje je; serwer ustawia z nich czas wysyłki w Allegro.
 */
export function DeliveryRefresher() {
  useEffect(() => {
    let stopped = false;
    const run = async () => {
      // Jedna karta naraz w tej przeglądarce.
      const lock = Number(localStorage.getItem(LOCK) ?? 0);
      if (Date.now() - lock < EVERY_MS - 60_000) return;
      if (!(isExtensionReady() || (await pingExtension(1500)))) return;
      localStorage.setItem(LOCK, String(Date.now()));
      const due = await dueDeliveryChecks(5).catch(() => []);
      for (const item of due) {
        if (stopped) return;
        try {
          const raw = await importViaExtension(item.url);
          await saveAmazonDelivery(raw.deliveryText === undefined
            ? { draftId: item.draftId, deliveryText: null, error: 'Zaktualizuj wtyczkę Galeria Amazon do wersji 2.9.2 — ta wersja nie odczytuje terminu dostawy' }
            : { draftId: item.draftId, deliveryText: raw.deliveryText ?? null });
        } catch (e) {
          await saveAmazonDelivery({ draftId: item.draftId, deliveryText: null, error: e instanceof Error ? e.message : 'Błąd odczytu amazon.pl' }).catch(() => {});
        }
      }
    };
    const first = setTimeout(run, 60_000);
    const timer = setInterval(run, EVERY_MS);
    return () => { stopped = true; clearTimeout(first); clearInterval(timer); };
  }, []);
  return null;
}
