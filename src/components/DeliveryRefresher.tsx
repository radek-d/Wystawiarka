'use client';

import { useEffect } from 'react';
import { api } from '@/lib/clientApi';
import { EXTENSION_GONE, importViaExtension, isExtensionReady, isExtensionWorking, pingExtension } from '@/lib/extensionBridge';

/** Gdy nic nie czeka na odczyt (albo wtyczka nie działa), sprawdzamy ponownie po tym czasie. */
const IDLE_MS = 2 * 60_000;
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
 * Gdy Wystawiarka jest otwarta, a wtyczka aktywna, czyta w tle karty amazon.pl bez przerwy, dopóki są karty do odczytu (każda co około 2 h).
 * Serwer wydaje karty po kilka i zajmuje je atomowo, więc kilka komputerów dzieli się kolejką bez dublowania. W jednej przeglądarce czyta jedna karta Wystawiarki:
 * ceny i terminy dostawy ofert z linkiem Amazon (także starych) oraz terminy dostawy szkiców. Serwer przelicza marżę
 * i ustawia czas wysyłki w Allegro (w starych ofertach tylko tych z dopisanym linkiem Amazon).
 */
export function DeliveryRefresher() {
  useEffect(() => {
    let stopped = false;
    const quit = new AbortController();
    const sleep = (ms: number) => new Promise<void>((resolve) => {
      const t = setTimeout(resolve, ms);
      quit.signal.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
    });
    const read = async (due: Due) => {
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
    const loop = async () => {
      while (!stopped) {
        // Sprawdzenie przed pobraniem listy: serwer oznacza wydane karty jako odczytane na 2 godziny.
        const due = (await isExtensionWorking()) ? await api<Due>('/api/amazon/refresh').catch(() => null) : null;
        if (due) await read(due);
        if (!due || !(due.offers.length + due.drafts.length + (due.sources?.length ?? 0))) await sleep(IDLE_MS);
      }
    };
    // Blokada przeglądarki: inne karty Wystawiarki czekają i przejmują odczyty, gdy ta zostanie zamknięta.
    const first = setTimeout(() => {
      (navigator.locks ? navigator.locks.request(LOCK, { signal: quit.signal }, loop) : loop()).catch(() => undefined);
    }, 10_000);
    return () => { stopped = true; quit.abort(); clearTimeout(first); };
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
  const res = await api<{ ok: boolean; price?: number | null; error?: string; handling?: string | null; retry?: boolean }>('/api/amazon/refresh', { json: body }).catch((e) => ({ ok: false, error: errorText(e), price: null }));
  if (!res.ok) return { ok: false, message: res.error ?? 'Nie udało się zapisać odczytu' };
  const shop = URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, '') : 'sklepu';
  if ('retry' in res && res.retry) return { ok: false, message: `Przeglądarka nie odczytała strony ${shop}: ${(body as { error?: string }).error}. Spróbuj ponownie za chwilę.` };
  const handling = 'handling' in res ? res.handling : null;
  const note = handling ? ` Czas wysyłki w Allegro: ${handling}.` : '';
  return res.price != null
    ? { ok: true, handling, message: `Odczytano cenę z ${shop}: ${res.price.toFixed(2).replace('.', ',')} zł.${note}` }
    : { ok: false, handling, message: `Nie odczytano ceny z ${shop}. Produkt może być niedostępny.${note}` };
}
