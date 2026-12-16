'use client';

import { useEffect } from 'react';
import { api } from '@/lib/clientApi';
import { EXTENSION_GONE, importViaExtension, isExtensionReady, isExtensionWorking, pingExtension } from '@/lib/extensionBridge';

const EVERY_MS = 15 * 60_000;
const LOCK = 'wystawiarka-delivery-refresh';
const OLD_EXTENSION = 'Zaktualizuj wtyczkę Galeria Amazon do wersji 2.9.2 — ta wersja nie odczytuje terminu dostawy';

type Due = { offers: { offerId: string; url: string }[]; drafts: { draftId: string; url: string }[]; sources?: { sourceId: string; url: string }[] };
// Zwykłe zapytania (nie akcje serwera), żeby odczyty w tle nie wstrzymywały przełączania stron.
// Przeładowana wtyczka to nie błąd karty Amazon, więc nie zapisujemy go przy ofercie.
const save = async (body: { error?: string | null; [key: string]: unknown }) => {
  if (body.error !== EXTENSION_GONE) await api('/api/amazon/refresh', { json: body }).catch(() => undefined);
};
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Błąd odczytu amazon.pl');

/**
 * Gdy Wystawiarka jest otwarta, a wtyczka aktywna, co 15 minut czyta w tle karty amazon.pl (po kilka, każda najwyżej co 6 h):
 * ceny i terminy dostawy ofert z linkiem Amazon (także starych) oraz terminy dostawy szkiców. Serwer przelicza marżę
 * i ustawia czas wysyłki w Allegro (w starych ofertach tylko tych z dopisanym linkiem Amazon).
 */
export function DeliveryRefresher() {
  useEffect(() => {
    let stopped = false;
    const run = async () => {
      // Jedna karta naraz w tej przeglądarce.
      const lock = Number(localStorage.getItem(LOCK) ?? 0);
      if (Date.now() - lock < EVERY_MS - 60_000) return;
      // Sprawdzenie przed pobraniem listy: serwer oznacza wybrane karty jako odczytane na 6 godzin.
      if (!(await isExtensionWorking())) return;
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
      for (const item of due.sources ?? []) {
        if (stopped) return;
        try {
          await save({ sourceId: item.sourceId, product: await importViaExtension(item.url) });
        } catch (e) {
          await save({ sourceId: item.sourceId, error: errorText(e) });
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

/** Odczyt ceny i dostawy jednej oferty od razu (po dopisaniu linku albo przyciskiem w rejestrze). Zwraca komunikat dla użytkownika. */
export const readOfferAmazonNow = (offerId: string, url: string) => readNow({ offerId }, url);
/** Odczyt ceny źródła zapasowego z karty produktu. */
export const readSourceNow = (sourceId: string, url: string) => readNow({ sourceId }, url);

async function readNow(target: { offerId: string } | { sourceId: string }, url: string): Promise<{ ok: boolean; message: string; noExtension?: boolean; handling?: string | null }> {
  if (!(isExtensionReady() || (await pingExtension(2000)))) {
    return { ok: false, noExtension: true, message: 'Brak aktywnej wtyczki Galeria Amazon — cena odczyta się, gdy wtyczka będzie włączona.' };
  }
  let body: unknown;
  try {
    body = { ...target, product: await importViaExtension(url) };
  } catch (e) {
    if (errorText(e) === EXTENSION_GONE) return { ok: false, noExtension: true, message: EXTENSION_GONE };
    body = { ...target, error: errorText(e) };
  }
  const res = await api<{ ok: boolean; price?: number | null; error?: string; handling?: string | null }>('/api/amazon/refresh', { json: body }).catch((e) => ({ ok: false, error: errorText(e), price: null }));
  if (!res.ok) return { ok: false, message: res.error ?? 'Nie udało się zapisać odczytu' };
  const handling = 'handling' in res ? res.handling : null;
  const note = handling ? ` Czas wysyłki w Allegro: ${handling}.` : '';
  return res.price != null
    ? { ok: true, handling, message: `Odczytano cenę z amazon.pl: ${res.price.toFixed(2).replace('.', ',')} zł.${note}` }
    : { ok: false, handling, message: `Nie odczytano ceny z amazon.pl. Produkt może być niedostępny.${note}` };
}
