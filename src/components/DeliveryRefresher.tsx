'use client';

import { useEffect } from 'react';
import { api } from '@/lib/clientApi';
import { importViaExtension, isExtensionReady, pingExtension } from '@/lib/extensionBridge';

const EVERY_MS = 15 * 60_000;
const LOCK = 'wystawiarka-delivery-refresh';
const OLD_EXTENSION = 'Zaktualizuj wtyczkę Galeria Amazon do wersji 2.9.2 — ta wersja nie odczytuje terminu dostawy';

type Due = { offers: { offerId: string; url: string }[]; drafts: { draftId: string; url: string }[] };
// Zwykłe zapytania (nie akcje serwera), żeby odczyty w tle nie wstrzymywały przełączania stron.
const save = (body: unknown) => api('/api/amazon/refresh', { json: body }).catch(() => undefined);
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Błąd odczytu amazon.pl');

/**
 * Gdy Wystawiarka jest otwarta, a wtyczka aktywna, co 15 minut czyta w tle karty amazon.pl (po kilka, każda najwyżej co 6 h):
 * ceny i terminy dostawy ofert z linkiem Amazon (także starych) oraz terminy dostawy szkiców. Serwer przelicza marżę
 * i ustawia czas wysyłki tylko w ofertach utworzonych przez Wystawiarkę.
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
      const due = await api<Due>('/api/amazon/refresh').catch(() => null);
      if (!due) return;
      for (const item of due.offers) {
        if (stopped) return;
        try {
          await save({ offerId: item.offerId, product: await importViaExtension(item.url) });
        } catch (e) {
          await save({ offerId: item.offerId, error: errorText(e) });
        }
      }
      for (const item of due.drafts) {
        if (stopped) return;
        try {
          const raw = await importViaExtension(item.url);
          await save(raw.deliveryText === undefined
            ? { draftId: item.draftId, deliveryText: null, error: OLD_EXTENSION }
            : { draftId: item.draftId, deliveryText: raw.deliveryText?.slice(0, 300) ?? null });
        } catch (e) {
          await save({ draftId: item.draftId, deliveryText: null, error: errorText(e) });
        }
      }
    };
    const first = setTimeout(run, 60_000);
    const timer = setInterval(run, EVERY_MS);
    return () => { stopped = true; clearTimeout(first); clearInterval(timer); };
  }, []);
  return null;
}
