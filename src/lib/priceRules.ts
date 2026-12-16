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
  // Stara oferta bez zauważonej zmiany ceny: pytamy dopiero, gdy marża jest za niska.
  return below || m.price_manual_from != null;
}

/** Koszt zakupu z odczytu starszego niż tyle godzin nie jest podstawą do zmiany ceny. */
export const COST_FRESH_HOURS = 48;
export const costIsStale = (readAt: string | null, now = Date.now()) => !readAt || now - Date.parse(readAt) > COST_FRESH_HOURS * 3_600_000;

export type ApprovalCheck = {
  legacy: boolean; legacyConsent: boolean; fullAccess: boolean; meetsThreshold: boolean; acceptBelow: boolean;
  costStale: boolean; costChanged: boolean; priceChanged: boolean; samePrice: boolean;
};

/** Edycja z rejestru: powód, dla którego zmiany nie wolno wysłać do Allegro, albo null. */
export function editBlocker(c: { legacy: boolean; legacyConsent: boolean; fullAccess: boolean; titleOrStockChanged: boolean }): string | null {
  if (c.titleOrStockChanged && !c.fullAccess) return 'Tytuł i liczbę sztuk zmienia szefostwo lub administrator. Możesz zmienić cenę.';
  if (c.legacy && !c.legacyConsent) return 'To stara oferta spoza Wystawiarki — zaznacz zgodę na jej zmianę w Allegro.';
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
