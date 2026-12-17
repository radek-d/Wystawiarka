// Reguły propozycji i akceptacji cen (czysta logika, testowana w priceRules.test.ts).
export type ProposalVersion = { current_price: number | string; proposed_price: number | string | null; purchase_gross: number | string | null };

const same = (a: number | string | null, b: number | string | null) =>
  a == null || b == null ? a == null && b == null : Math.abs(Number(a) - Number(b)) < 0.005;
export const sameProposal = (a: ProposalVersion, b: ProposalVersion) =>
  same(a.current_price, b.current_price) && same(a.proposed_price, b.proposed_price) && same(a.purchase_gross, b.purchase_gross);

/**
 * Co zrobić z propozycją po przeliczeniu marży. `last` to najnowszy wiersz propozycji tej oferty.
 * Ta sama sytuacja nie tworzy drugiej propozycji, także gdy człowiek już ją odrzucił.
 */
export function nextProposalStep(last: (ProposalVersion & { status: string }) | null, now: ProposalVersion & { below: boolean }): 'none' | 'resolve' | 'create' | 'replace' {
  if (last && (last.status === 'sending' || last.status === 'uncertain')) return 'none';
  if (!now.below) return last?.status === 'open' ? 'resolve' : 'none';
  if (last && (last.status === 'open' || last.status === 'rejected') && sameProposal(last, now)) return 'none';
  return last?.status === 'open' ? 'replace' : 'create';
}

/** Cena ustawiona w Allegro poza Wystawiarką i ewentualna decyzja „zostaw tę cenę” (pola offers.price_manual_*, ustawia je wyzwalacz w bazie). */
export type ManualPrice = { price_manual_at: string | null; price_manual_from: number | string | null; price_manual_kept_at: string | null; price_manual_kept_cost: number | string | null };

/**
 * Czy zapytać, co zrobić z ceną ustawioną w Allegro. Takiej ceny Wystawiarka nie poprawia i nie tworzy dla niej propozycji.
 * Po decyzji „zostaw” pytanie wraca tylko, gdy koszt zakupu się zmienił i marża jest poniżej progu.
 */
export function asksAboutManualPrice(m: ManualPrice, cost: number | string | null, below: boolean): boolean {
  if (!m.price_manual_at) return false;
  if (m.price_manual_kept_at) return below && cost != null && !same(m.price_manual_kept_cost, cost);
  // Stara oferta z kosztem z Amazona: pytamy o cenę raz, także przy dobrej marży (decyzja Tomka 16.12.2026).
  return below || m.price_manual_from != null || cost != null;
}

/** Po zmianie kosztu nie ma już czego zmieniać: marża jest dobra, a podpowiedź nie daje niższej ceny (decyzja Tomka 16.12.2026: taki alert znika). */
export const costChangeSettled = (below: boolean, price: number, suggested: number | undefined) => !below && (suggested == null || suggested >= price);

/** Cena oferty, gdy produkt jest niedostępny na amazon.pl (decyzja Tomka 16.12.2026): oferta zostaje, ale nikt jej nie kupi po starej cenie. */
export const UNAVAILABLE_PRICE = 4999.99;

/**
 * Alert przy produkcie niedostępnym na amazon.pl: przy cenie 4999,99 zł lub wyższej (już chroni przed sprzedażą) tylko prośba
 * o nowy link, przy niższej prośba o podniesienie ceny, a bez ceny Allegro nic.
 */
export const unavailableAlertType = (sale: number | null) => (sale == null ? null : sale >= UNAVAILABLE_PRICE ? 'amazon_link' as const : 'out_of_stock' as const);
/** Wpis w offer_amazon.error przy potwierdzonej niedostępności; każdy inny błąd to tylko nieudany odczyt. */
export const UNAVAILABLE = 'Produkt niedostępny na amazon.pl';
export const isUnavailable = (availabilityText: string | null | undefined) => /(obecnie|aktualnie) niedostępn|currently unavailable/i.test(availabilityText ?? '');

/**
 * Niedostępny na amazon.pl: tekst „Obecnie niedostępny” albo karta wczytana (z tytułem), ale bez żadnej ceny, także w „Wszystkie opcje zakupu”
 * (decyzja Tomka 17.12.2026). Karta, która się nie wczytała, to błąd odczytu, a nie brak produktu.
 */
export const unavailableOnCard = (price: number | null, availabilityText: string | null | undefined) => isUnavailable(availabilityText) || price == null;

/**
 * Błąd odczytu, który nie mówi nic o produkcie (karta przeglądarki, przekroczony czas, przeładowana wtyczka): ponawiamy go
 * po chwili, bez alertu i bez zmiany ostatniego wyniku. Strona bez danych produktu albo zły link to sprawa do sprawdzenia.
 */
export const retryableReadError = (error: string) => !/^(?:Amazon nie udostępnił|Wklej prawidłowy link)/.test(error);

/** Stan ostatniego odczytu amazon.pl dla wtyczki przy zamówieniach: dostępność i termin dostawy z chwili odczytu. */
export function amazonReadState(r: { delivery_date: string | null; price_read_at: string | null; checked_at: string | null; error: string | null }) {
  if (r.error === UNAVAILABLE) return { status: 'unavailable' as const, delivery: null, readAt: r.checked_at };
  if (r.error && r.checked_at && (!r.price_read_at || Date.parse(r.checked_at) > Date.parse(r.price_read_at))) return { status: 'error' as const, delivery: null, readAt: r.checked_at };
  if (r.price_read_at) return { status: 'ok' as const, delivery: r.delivery_date, readAt: r.price_read_at };
  return null;
}

/** Cena po powrocie produktu na Amazon: ta sprzed blokady, a gdy przy nowym koszcie jest za niska, najniższa dobra. */
export function priceAfterReturn(before: number | null, suggested: number | null): number | null {
  if (before == null || before >= UNAVAILABLE_PRICE) return suggested;
  return Math.max(before, suggested ?? 0);
}

/** Koszt zakupu z odczytu starszego niż tyle godzin nie jest podstawą do zmiany ceny. */
export const COST_FRESH_HOURS = 48;
export const costIsStale = (readAt: string | null, now = Date.now()) => !readAt || now - Date.parse(readAt) > COST_FRESH_HOURS * 3_600_000;

export type ApprovalCheck = {
  legacy: boolean; legacyConsent: boolean; fullAccess: boolean; meetsThreshold: boolean; acceptBelow: boolean;
  costStale: boolean; costChanged: boolean; priceChanged: boolean; samePrice: boolean;
};

/** Powód, dla którego zakończonej oferty nie wolno wznowić z zatwierdzonymi danymi, albo null. */
export function resumeBlocker(c: Omit<ApprovalCheck, 'samePrice'> & { handlingChanged: boolean }): string | null {
  if (!c.fullAccess) return 'Ofertę może wznowić szefostwo lub administrator.';
  if (c.handlingChanged) return 'Termin dostawy na Amazonie zmienił się od otwarcia okna. Otwórz je ponownie.';
  return approvalBlocker({ ...c, samePrice: false })?.error ?? null;
}

/** Edycja z rejestru: powód, dla którego zmiany nie wolno wysłać do Allegro, albo null. */
export function editBlocker(c: { legacy: boolean; legacyConsent: boolean; fullAccess: boolean; titleOrStockChanged: boolean }): string | null {
  if (c.titleOrStockChanged && !c.fullAccess) return 'Tytuł i liczbę sztuk zmienia szefostwo lub administrator. Możesz zmienić cenę.';
  if (c.legacy && !c.legacyConsent) return 'To stara oferta spoza Wystawiarki — zaznacz zgodę na jej zmianę w Allegro.';
  return null;
}

/** Powód, dla którego zatwierdzonego czasu wysyłki (z `from` na `to`) nie wolno wysłać do Allegro, albo null. */
export function handlingBlocker(c: { from: string; to: string; current: string | null; wanted: string | null; readAt: string | null }): string | null {
  if (costIsStale(c.readAt)) return `Odczyt dostawy z Amazona jest starszy niż ${COST_FRESH_HOURS} godzin. Odśwież ceny i dostawy Amazon i spróbuj ponownie.`;
  if (c.wanted !== c.to) return 'Termin dostawy na Amazonie zmienił się w międzyczasie. Odśwież stronę i sprawdź nową propozycję.';
  if (c.current !== c.from) return 'Czas wysyłki w Allegro zmienił się w międzyczasie. Odśwież stronę i sprawdź nową propozycję.';
  return null;
}

/** Powód, dla którego zatwierdzonej ceny nie wolno wysłać do Allegro, albo null. reload: dane w oknie trzeba wczytać od nowa. */
export function approvalBlocker(c: ApprovalCheck): { error: string; reload?: true } | null {
  if (c.priceChanged) return { error: 'Cena w Allegro zmieniła się od otwarcia okna. Sprawdź nowe wyliczenie i zatwierdź ponownie.', reload: true };
  if (c.costChanged) return { error: 'Koszt zakupu zmienił się od otwarcia okna. Sprawdź nowe wyliczenie i zatwierdź ponownie.', reload: true };
  if (c.costStale) return { error: `Odczyt ceny Amazon jest starszy niż ${COST_FRESH_HOURS} godzin. Odśwież ceny Amazon i spróbuj ponownie.` };
  if (c.samePrice) return { error: 'Nowa cena jest taka sama jak obecna.' };
  if (c.legacy && !c.legacyConsent) return { error: 'To stara oferta spoza Wystawiarki — zaznacz zgodę na zmianę jej ceny w Allegro.' };
  if (!c.meetsThreshold && !c.fullAccess) return { error: 'Cenę poniżej progu marży może zatwierdzić tylko szefostwo lub administrator.' };
  if (!c.meetsThreshold && !c.acceptBelow) return { error: 'Cena jest poniżej progu marży — potwierdź to zaznaczeniem albo podnieś cenę.' };
  return null;
}
