// Diagnostyka: grupowanie błędów, termin harmonogramu i oczyszczony raport (czysta logika, testowana w diagnostics.test.ts).

export const MODULES: Record<string, { label: string; nextStep: string }> = {
  allegro_publish: { label: 'Publikacja w Allegro', nextStep: 'Otwórz szkic, popraw wskazane pole i zatwierdź go ponownie.' },
  allegro_sync: { label: 'Synchronizacja Allegro', nextStep: 'Sprawdź połączenie konta i wznów synchronizację.' },
  allegro_handling_time: { label: 'Czas wysyłki', nextStep: 'Otwórz szkic i sprawdź termin dostawy. Kolejny odczyt z Amazona ponowi zmianę.' },
  allegro_resume: { label: 'Wznowienie oferty', nextStep: 'Sprawdź stan oferty w Allegro. Jeśli nadal jest zakończona, otwórz Alerty i wybierz „Wznów ofertę”.' },
  allegro_price: { label: 'Zmiana ceny', nextStep: 'Otwórz Alerty i wybierz „Sprawdź i zmień cenę”, żeby odczytać stan z Allegro.' },
};
export const moduleInfo = (m: string) => MODULES[m] ?? { label: m, nextStep: 'Skopiuj raport i przekaż go osobie, która rozwija aplikację.' };

export type EventRow = {
  id: number; module: string; code: string; message: string; allegro_account_id: string | null; ref: Record<string, unknown> | null;
  first_seen_at: string; last_seen_at: string; occurrences: number; resolved_at: string | null;
};
export type EventGroup = Omit<EventRow, 'id' | 'ref'> & { key: string; ids: number[]; draftIds: string[]; operationIds: string[] };

/** Ten sam moduł, kod, konto i treść to jedna sprawa; rozwiązane trzymamy osobno od otwartych. */
export function groupEvents(rows: EventRow[]): EventGroup[] {
  const by = new Map<string, EventGroup>();
  for (const { id, ref, ...r } of rows) {
    const key = [r.module, r.code, r.allegro_account_id, r.message, !!r.resolved_at].join('|');
    const g = by.get(key) ?? { ...r, key, ids: [], draftIds: [], operationIds: [], occurrences: 0 };
    g.ids.push(id);
    g.occurrences += r.occurrences;
    if (r.first_seen_at < g.first_seen_at) g.first_seen_at = r.first_seen_at;
    if (r.last_seen_at > g.last_seen_at) g.last_seen_at = r.last_seen_at;
    const add = (list: string[], v: unknown) => { for (const x of Array.isArray(v) ? v : [v]) if (typeof x === 'string' && !list.includes(x)) list.push(x); };
    add(g.draftIds, ref?.draft_id);
    add(g.draftIds, ref?.draft_ids);
    add(g.operationIds, ref?.operation_id);
    by.set(key, g);
  }
  return [...by.values()].sort((a, b) => b.last_seen_at.localeCompare(a.last_seen_at));
}

/** Synchronizacja co 15 minut; plan Hobby przesuwa start nawet o 15 minut, więc opóźnienie liczymy od 45 minut. */
export const SYNC_EVERY_MIN = 15;
export const SYNC_LATE_MIN = 45;
export const nextSyncAt = (now = Date.now()) => new Date(Math.floor(now / (SYNC_EVERY_MIN * 60_000) + 1) * SYNC_EVERY_MIN * 60_000).toISOString();
export const syncIsLate = (last: string | null, now = Date.now()) => !last || now - Date.parse(last) > SYNC_LATE_MIN * 60_000;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** Usuwa z raportu tokeny, klucze, e-maile i numery telefonów. Identyfikatory spraw (UUID) zostają. */
export const sanitize = (text: string) => text
  .replace(/\b[\w.+-]+@[\w-]+(\.[\w-]+)+\b/g, '[e-mail]')
  .replace(/\bBearer\s+\S+/gi, 'Bearer [token]')
  .replace(/\b(access_token|refresh_token|client_secret|api_?key|code|state|password)(["']?\s*[=:]\s*["']?)[^\s"'&,}]+/gi, '$1$2[ukryte]')
  .replace(/[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '[token]')
  .replace(/[A-Za-z0-9_-]{32,}/g, (m) => (UUID.test(m) ? m : '[token]'))
  .replace(/(?<![\w-])(?:\+48[ -]?)?\d{3}[ -]\d{3}[ -]\d{3}(?![\w-])/g, '[telefon]');
