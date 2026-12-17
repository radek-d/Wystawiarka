import { describe, expect, it } from 'vitest';
import { amazonReadState, approvalBlocker, asksAboutManualPrice, costChangeSettled, UNAVAILABLE, costIsStale, editBlocker, nextProposalStep, type ApprovalCheck, handlingBlocker, isUnavailable, priceAfterReturn, resumeBlocker, retryableReadError, unavailableAlertType, unavailableOnCard } from './priceRules';

const v = { current_price: '100.00', proposed_price: '129.99', purchase_gross: '70.00' };
const now = { current_price: 100, proposed_price: 129.99, purchase_gross: 70, below: true };

describe('nextProposalStep', () => {
  it('tworzy jedną propozycję na tę samą sytuację i szanuje odrzucenie', () => {
    expect(nextProposalStep(null, now)).toBe('create');
    expect(nextProposalStep({ ...v, status: 'open' }, now)).toBe('none');
    expect(nextProposalStep({ ...v, status: 'rejected' }, now)).toBe('none');
  });
  it('dalsza zmiana kosztu daje nową propozycję, powrót marży rozwiązuje otwartą', () => {
    expect(nextProposalStep({ ...v, status: 'open' }, { ...now, purchase_gross: 75 })).toBe('replace');
    expect(nextProposalStep({ ...v, status: 'rejected' }, { ...now, purchase_gross: 75 })).toBe('create');
    expect(nextProposalStep({ ...v, status: 'open' }, { ...now, below: false })).toBe('resolve');
    expect(nextProposalStep({ ...v, status: 'confirmed' }, { ...now, below: false })).toBe('none');
  });
  it('nie rusza zmiany, która jest w drodze do Allegro', () => {
    expect(nextProposalStep({ ...v, status: 'sending' }, { ...now, purchase_gross: 75 })).toBe('none');
    expect(nextProposalStep({ ...v, status: 'uncertain' }, { ...now, below: false })).toBe('none');
  });
  it('brak ceny spełniającej próg też jest stabilną propozycją', () => {
    expect(nextProposalStep({ ...v, proposed_price: null, status: 'open' }, { ...now, proposed_price: null })).toBe('none');
  });
});

describe('asksAboutManualPrice', () => {
  const m = { price_manual_at: '2026-12-15T12:00:00Z', price_manual_from: '129.99', price_manual_kept_at: null, price_manual_kept_cost: null };
  it('pyta o cenę zmienioną w Allegro, także gdy marża jest dobra', () => {
    expect(asksAboutManualPrice(m, 70, false)).toBe(true);
    expect(asksAboutManualPrice({ ...m, price_manual_at: null }, 70, true)).toBe(false);
  });
  it('o starą ofertę z kosztem z Amazona pyta raz, także przy dobrej marży', () => {
    expect(asksAboutManualPrice({ ...m, price_manual_from: null }, 70, false)).toBe(true);
    expect(asksAboutManualPrice({ ...m, price_manual_from: null }, null, false)).toBe(false);
    expect(asksAboutManualPrice({ ...m, price_manual_from: null, price_manual_kept_at: '2026-12-16T08:00:00Z', price_manual_kept_cost: '70' }, 70, false)).toBe(false);
    expect(asksAboutManualPrice({ ...m, price_manual_from: null }, 70, true)).toBe(true);
  });
  it('po „zostaw” wraca tylko, gdy nowy koszt daje za niską marżę', () => {
    const kept = { ...m, price_manual_kept_at: '2026-12-15T13:00:00Z', price_manual_kept_cost: '70.00' };
    expect(asksAboutManualPrice(kept, 70, true)).toBe(false);
    expect(asksAboutManualPrice(kept, 75, false)).toBe(false);
    expect(asksAboutManualPrice(kept, 75, true)).toBe(true);
    expect(asksAboutManualPrice(kept, null, true)).toBe(false);
  });
});

describe('approvalBlocker', () => {
  const ok: ApprovalCheck = { legacy: false, legacyConsent: false, fullAccess: false, meetsThreshold: true, acceptBelow: false,
    costStale: false, costChanged: false, priceChanged: false, samePrice: false };
  it('pracownica może zatwierdzić cenę powyżej progu w ofercie Wystawiarki', () => {
    expect(approvalBlocker(ok)).toBeNull();
  });
  it('stara oferta wymaga osobnej zgody, także od szefostwa; pracownica może ją dać', () => {
    expect(approvalBlocker({ ...ok, legacy: true })).not.toBeNull();
    expect(approvalBlocker({ ...ok, legacy: true, fullAccess: true })).not.toBeNull();
    expect(approvalBlocker({ ...ok, legacy: true, legacyConsent: true })).toBeNull();
    expect(approvalBlocker({ ...ok, legacy: true, legacyConsent: true, meetsThreshold: false, acceptBelow: true })).not.toBeNull();
  });
  it('edycja z rejestru: pracownica zmienia cenę, starą ofertę tylko ze zgodą', () => {
    const edit = { legacy: true, legacyConsent: true, fullAccess: false, titleOrStockChanged: false };
    expect(editBlocker(edit)).toBeNull();
    expect(editBlocker({ ...edit, legacyConsent: false })).not.toBeNull();
    expect(editBlocker({ ...edit, legacyConsent: false, fullAccess: true })).not.toBeNull();
    expect(editBlocker({ ...edit, titleOrStockChanged: true })).not.toBeNull();
    expect(editBlocker({ ...edit, titleOrStockChanged: true, fullAccess: true })).toBeNull();
    expect(editBlocker({ ...edit, legacy: false, legacyConsent: false })).toBeNull();
  });
  it('cena poniżej progu: tylko szefostwo i tylko świadomie', () => {
    expect(approvalBlocker({ ...ok, meetsThreshold: false, acceptBelow: true })).not.toBeNull();
    expect(approvalBlocker({ ...ok, meetsThreshold: false, fullAccess: true })).not.toBeNull();
    expect(approvalBlocker({ ...ok, meetsThreshold: false, fullAccess: true, acceptBelow: true })).toBeNull();
  });
  it('zmienione dane wymagają ponownej akceptacji, stary odczyt blokuje', () => {
    expect(approvalBlocker({ ...ok, priceChanged: true })).toMatchObject({ reload: true });
    expect(approvalBlocker({ ...ok, costChanged: true })).toMatchObject({ reload: true });
    expect(approvalBlocker({ ...ok, costStale: true })).not.toBeNull();
  });
  it('wiek odczytu', () => {
    const t = Date.parse('2026-12-15T12:00:00Z');
    expect(costIsStale('2026-12-14T12:00:00Z', t)).toBe(false);
    expect(costIsStale('2026-12-13T11:00:00Z', t)).toBe(true);
    expect(costIsStale(null, t)).toBe(true);
  });
});

it('handlingBlocker przepuszcza tylko zmianę, którą człowiek widział, ze świeżego odczytu', () => {
  const c = { from: 'PT24H', to: 'PT336H', current: 'PT24H', wanted: 'PT336H', readAt: new Date().toISOString() };
  expect(handlingBlocker(c)).toBeNull();
  expect(handlingBlocker({ ...c, wanted: 'PT240H' })).toContain('Termin dostawy');
  expect(handlingBlocker({ ...c, current: 'PT48H' })).toContain('Allegro');
  expect(handlingBlocker({ ...c, readAt: '2026-01-01T00:00:00Z' })).toContain('starszy');
  expect(handlingBlocker({ ...c, readAt: null })).toContain('starszy');
});

it('unavailableOnCard: wczytana karta bez ceny to brak produktu, karta z ceną według tekstu dostępności', () => {
  expect(unavailableOnCard(null, null)).toBe(true);
  expect(unavailableOnCard(59.99, 'Obecnie niedostępny.')).toBe(true);
  expect(unavailableOnCard(59.99, 'Tymczasowo brak w magazynie. Zamów teraz')).toBe(false);
  expect(unavailableOnCard(59.99, null)).toBe(false);
});

it('isUnavailable rozpoznaje tylko potwierdzony brak produktu', () => {
  for (const t of ['Obecnie niedostępny. Nie wiemy, kiedy lub czy ten produkt będzie ponownie dostępny.', 'Aktualnie niedostępny', 'Currently unavailable.']) expect(isUnavailable(t)).toBe(true);
  for (const t of ['Dostępny', 'Zostało tylko 2 szt.', 'Tymczasowo brak w magazynie. Zamów teraz', '', null, undefined]) expect(isUnavailable(t)).toBe(false);
});
it('priceAfterReturn przywraca cenę sprzed blokady, ale nie poniżej najniższej dobrej', () => {
  expect(priceAfterReturn(169.99, 149.99)).toBe(169.99);
  expect(priceAfterReturn(169.99, 189.99)).toBe(189.99);
  expect(priceAfterReturn(null, 189.99)).toBe(189.99);
  expect(priceAfterReturn(9999.99, 189.99)).toBe(189.99);
  expect(priceAfterReturn(169.99, null)).toBe(169.99);
});

it('amazonReadState: niedostępny, nieudany odczyt i dostawa tylko z udanego odczytu', () => {
  const base = { delivery_date: '2026-12-19', price_read_at: '2026-12-16T07:00:00Z', checked_at: '2026-12-16T07:00:00Z', error: null };
  expect(amazonReadState(base)).toEqual({ status: 'ok', delivery: '2026-12-19', readAt: base.price_read_at });
  expect(amazonReadState({ ...base, error: UNAVAILABLE, checked_at: '2026-12-16T13:00:00Z' })).toMatchObject({ status: 'unavailable', delivery: null });
  expect(amazonReadState({ ...base, error: 'Nie odczytano ceny', checked_at: '2026-12-16T13:00:00Z' })).toMatchObject({ status: 'error', delivery: null });
  expect(amazonReadState({ ...base, error: 'stary błąd', checked_at: '2026-12-16T06:00:00Z' })?.status).toBe('ok');
  expect(amazonReadState({ delivery_date: null, price_read_at: null, checked_at: null, error: null })).toBeNull();
});

it('unavailableAlertType: od 4999,99 zł prośba o nowy link, niżej o podniesienie ceny', () => {
  expect(unavailableAlertType(4999.99)).toBe('amazon_link');
  expect(unavailableAlertType(9999.99)).toBe('amazon_link');
  expect(unavailableAlertType(4999.98)).toBe('out_of_stock');
  expect(unavailableAlertType(59.99)).toBe('out_of_stock');
  expect(unavailableAlertType(null)).toBeNull();
});

it('retryableReadError: błąd przeglądarki ponawiamy, martwą kartę i zły link zgłaszamy', () => {
  expect(retryableReadError('Tabs cannot be edited right now (user may be dragging a tab).')).toBe(true);
  expect(retryableReadError('Przekroczono czas oczekiwania na odpowiedź wtyczki Galeria Amazon.')).toBe(true);
  expect(retryableReadError('Amazon nie udostępnił danych tej oferty w przeglądarce. Otwórz link ręcznie')).toBe(false);
  expect(retryableReadError('Wklej prawidłowy link HTTPS do produktu Amazon (/dp/ASIN).')).toBe(false);
});

it('costChangeSettled zamyka alert o koszcie, gdy cena w Allegro jest już dobra', () => {
  expect(costChangeSettled(false, 583.99, undefined)).toBe(true); // podpowiedź równa obecnej cenie
  expect(costChangeSettled(false, 498.98, 498.99)).toBe(true);
  expect(costChangeSettled(false, 583.99, 549.99)).toBe(false); // można obniżyć
  expect(costChangeSettled(true, 583.99, 623.99)).toBe(false);
});

it('resumeBlocker wznawia ofertę tylko z aktualnymi, zatwierdzonymi danymi', () => {
  const ok = { handlingChanged: false, legacy: true, legacyConsent: true, fullAccess: true, meetsThreshold: true, acceptBelow: false, costStale: false, costChanged: false, priceChanged: false };
  expect(resumeBlocker(ok)).toBeNull();
  expect(resumeBlocker({ ...ok, fullAccess: false })).toMatch(/szefostwo/);
  expect(resumeBlocker({ ...ok, handlingChanged: true })).toMatch(/Termin dostawy/);
  expect(resumeBlocker({ ...ok, legacyConsent: false })).toMatch(/zgodę/);
  expect(resumeBlocker({ ...ok, costStale: true })).toMatch(/starszy/);
  expect(resumeBlocker({ ...ok, meetsThreshold: false })).toMatch(/poniżej progu/);
  expect(resumeBlocker({ ...ok, meetsThreshold: false, acceptBelow: true })).toBeNull();
});
