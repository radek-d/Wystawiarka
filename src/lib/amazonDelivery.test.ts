import { describe, expect, it } from 'vitest';
import { daysBetween, handlingTimeFor, isPolishHoliday, legacyHandling, parseDeliveryDate } from './amazonDelivery';

const READ = '2026-12-11T10:00:00Z';

describe('parseDeliveryDate', () => {
  it('czyta datę z amazon.pl, przy zakresie bierze początek, styczeń w grudniu to kolejny rok', () => {
    expect(parseDeliveryDate('Dostawa GRATIS piątek, 13 grudnia', READ)).toBe('2026-12-13');
    expect(parseDeliveryDate('13 - 16 grudnia', READ)).toBe('2026-12-13');
    expect(parseDeliveryDate('30 grudnia - 2 stycznia', READ)).toBe('2026-12-30');
    expect(parseDeliveryDate('wtorek, 5 stycznia', READ)).toBe('2027-01-05');
  });
  it('rozumie dziś/jutro, a bez daty zwraca null', () => {
    expect(parseDeliveryDate('Dostawa jutro', READ)).toBe('2026-12-12');
    expect(parseDeliveryDate('Dostawa dziś do 22:00', READ)).toBe('2026-12-11');
    expect(parseDeliveryDate('jutro, 12 grudnia', READ)).toBe('2026-12-12');
    expect(parseDeliveryDate('Obecnie niedostępny', READ)).toBeNull();
    expect(parseDeliveryDate(null, READ)).toBeNull();
  });
  it('formaty innych sklepów (READ to piątek 11 grudnia 2026)', () => {
    expect(parseDeliveryDate('Dostawa czw. 17 gru.', READ)).toBe('2026-12-17');
    expect(parseDeliveryDate('Kurier: dostawa 15.12', READ)).toBe('2026-12-15');
    expect(parseDeliveryDate('Odbiór 05.01.2027', READ)).toBe('2027-01-05');
    expect(parseDeliveryDate('Dostawa pojutrze', READ)).toBe('2026-12-13');
    expect(parseDeliveryDate('U Ciebie we wtorek', READ)).toBe('2026-12-15');
    expect(parseDeliveryDate('Dostawa w piątek', READ)).toBe('2026-12-18');
    // Wysyłka w 24 h: nadanie w poniedziałek, dostawa we wtorek.
    expect(parseDeliveryDate('Wysyłka w 24 godziny', READ)).toBe('2026-12-15');
    expect(parseDeliveryDate('Dostawa w 2-3 dni robocze', READ)).toBe('2026-12-16');
    expect(parseDeliveryDate('Cena 19.99 zł | Zwrot do 30 dni', READ)).toBeNull();
    expect(parseDeliveryDate('Zamów w ciągu 3 godz. 20 min', READ)).toBeNull();
  });
  it('daysBetween', () => {
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1);
    expect(daysBetween('2026-12-13', '2026-12-15')).toBe(2);
  });
});

describe('handlingTimeFor', () => {
  it('ta sama data dostawy co na Amazonie: dni robocze do dostawy minus 1 dzień przesyłki, najmniej 1', () => {
    // Odczyt w piątek 11.12: dostawa w weekend albo w poniedziałek → 1 dzień.
    expect(handlingTimeFor('2026-12-11', READ)).toBe('PT24H');
    expect(handlingTimeFor('2026-12-13', READ)).toBe('PT24H');
    expect(handlingTimeFor('2026-12-14', READ)).toBe('PT24H');
    // Wtorek: wysyłka w poniedziałek, dostawa we wtorek.
    expect(handlingTimeFor('2026-12-15', READ)).toBe('PT24H');
    // Czwartek 17.12: 4 dni robocze → 3 dni wysyłki.
    expect(handlingTimeFor('2026-12-17', READ)).toBe('PT72H');
    // Przez święta: 21.12 → 28.12 to tylko 22, 23 i 28 grudnia → 2 dni.
    expect(handlingTimeFor('2026-12-28', '2026-12-21T08:00:00Z')).toBe('PT48H');
    // Poniedziałek 21.12: 6 dni roboczych → 5 dni. Wtorek 22.12: 6 dni wysyłki nie ma w Allegro → 7.
    expect(handlingTimeFor('2026-12-21', READ)).toBe('PT120H');
    expect(handlingTimeFor('2026-12-22', READ)).toBe('PT168H');
    expect(handlingTimeFor('2027-02-11', READ)).toBe('PT504H');
  });

  it('święta: Wielkanoc 2027 to 28 marca', () => {
    expect([isPolishHoliday('2027-03-29'), isPolishHoliday('2027-05-27'), isPolishHoliday('2027-03-30'), isPolishHoliday('2026-12-24')]).toEqual([true, true, false, true]);
  });
});

it('legacyHandling liczy od ostatniego udanego odczytu, a po błędzie nic nie proponuje', () => {
  const x = { delivery_date: '2026-12-14', price_read_at: READ, error: null };
  expect(legacyHandling(x)).toBe('PT24H');
  expect(legacyHandling({ ...x, error: 'Nie odczytano ceny' })).toBeNull();
  expect(legacyHandling({ ...x, delivery_date: null })).toBeNull();
});
