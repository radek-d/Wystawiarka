// Synchronizacja zmian ofert (GET /sale/offer-events) wszystkich połączonych kont Allegro co 5 minut (Vercel Schedules, plan Pro — na Hobby minimum to 15 minut, prywatna funkcja).
// Tylko odczyt z Allegro; handleSchedule odrzuca wywołania, które nie pochodzą z harmonogramu.
import { handleSchedule } from '@vercel/schedules';
import { refreshAllAssortments } from '@/lib/allegroImport';

export const maxDuration = 300;

/** Zapas na dokończenie bieżącej strony importu i zapis postępu przed limitem funkcji. */
const RESERVE_MS = 60_000;

export const POST = handleSchedule(async (metadata) => {
  // Po przestoju harmonogram dostarcza zaległe uruchomienia; stare pomijamy, bo kolejne dogoni zdarzenia od kursora.
  if (Date.now() - metadata.scheduledAt.getTime() > 4 * 60_000) return;
  // Po terminie nie zaczynamy kolejnej strony ani konta; przerwany import wznowi następne uruchomienie.
  const results = await refreshAllAssortments(Date.now() + maxDuration * 1000 - RESERVE_MS);
  console.log(`refresh-assortment ${metadata.executionId}`, JSON.stringify(results.map((r) => ({
    ok: r.ok, events: 'events' in r ? r.events : 0, fullImport: 'fullImport' in r && r.fullImport, done: 'done' in r ? r.done : false,
  }))));
});
