// Jednolite etykiety statusów (sekcja 4: rozróżnij tekstem oczekujące na decyzję, zatwierdzone i wykonane).
export type Tone = 'neutral' | 'info' | 'warn' | 'ok' | 'bad';

export const DRAFT_STATUS: Record<string, { label: string; tone: Tone; hint: string }> = {
  DRAFT: { label: 'Szkic w edycji', tone: 'neutral', hint: 'Uzupełnij braki i wyślij do akceptacji' },
  PENDING_APPROVAL: { label: 'Oczekuje na decyzję', tone: 'warn', hint: 'Sprawdź i zaakceptuj albo zwróć do poprawy' },
  NEEDS_FIX: { label: 'Zwrócony do poprawy', tone: 'bad', hint: 'Popraw wskazane elementy' },
  APPROVED: { label: 'Zatwierdzony', tone: 'info', hint: 'Oferta zostanie utworzona w Allegro' },
  CREATING: { label: 'Tworzenie w Allegro…', tone: 'info', hint: 'Czekamy na potwierdzenie Allegro' },
  CREATED_INACTIVE: { label: 'Utworzony w Allegro (nieaktywny)', tone: 'ok', hint: 'Allegro nie wystawiło oferty — kliknij „Wystaw w Allegro”' },
  PENDING_PUBLISH: { label: 'Aktywacja w toku', tone: 'info', hint: 'Czekamy na potwierdzenie Allegro' },
  ACTIVE: { label: 'Aktywna w Allegro', tone: 'ok', hint: '' },
  ERROR: { label: 'Błąd', tone: 'bad', hint: 'Sprawdź przyczynę i ponów' },
  UNCERTAIN: { label: 'Wynik niepewny', tone: 'warn', hint: 'Sprawdzamy stan w Allegro przed ponowieniem' },
  DELETED_IN_ALLEGRO: { label: 'Usunięta w Allegro', tone: 'neutral', hint: 'Oferty nie ma już w Allegro — możesz usunąć szkic' },
};

export const TONE_CLASS: Record<Tone, string> = {
  neutral: 'bg-muted text-foreground border-border',
  info: 'bg-info-soft text-info border-info/30',
  warn: 'bg-warn-soft text-warn border-warn/30',
  ok: 'bg-ok-soft text-ok border-ok/30',
  bad: 'bg-bad-soft text-bad border-bad/30',
};

export const ROLE_LABEL = { manager: 'Szefostwo', admin: 'Administrator', employee: 'Pracownica' } as const;

/** Szkice, które można jeszcze poprawiać w szybkiej weryfikacji. */
export const QUICK_REVIEW_STATUSES = new Set(['PENDING_APPROVAL', 'DRAFT', 'NEEDS_FIX', 'ERROR']);

/** Tyle szkiców można zaakceptować naraz: każdy to do 16 zdjęć wysyłanych do Allegro, a akcja serwera ma ograniczony czas. */
export const APPROVE_LIMIT = 10;
