import { describe, expect, it } from 'vitest';
import { daysBetween, handlingTimeFor, legacyHandling, parseDeliveryDate } from './amazonDelivery';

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
  it('daysBetween', () => {
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1);
    expect(daysBetween('2026-12-13', '2026-12-15')).toBe(2);
  });
});

describe('handlingTimeFor', () => {
  it('1–2 dni → 1 dzień, 3 → 2 dni, 4+ → tyle samo (najbliższa wartość Allegro w górę)', () => {
    expect(handlingTimeFor('2026-12-11', READ)).toBe('PT24H');
    expect(handlingTimeFor('2026-12-12', READ)).toBe('PT24H');
    expect(handlingTimeFor('2026-12-13', READ)).toBe('PT24H');
    expect(handlingTimeFor('2026-12-14', READ)).toBe('PT48H');
    expect(handlingTimeFor('2026-12-15', READ)).toBe('PT96H');
    expect(handlingTimeFor('2026-12-17', READ)).toBe('PT168H');
    expect(handlingTimeFor('2027-02-11', READ)).toBe('PT504H');
  });
});

it('legacyHandling liczy od ostatniego udanego odczytu, a po błędzie nic nie proponuje', () => {
  const x = { delivery_date: '2026-12-14', price_read_at: READ, error: null };
  expect(legacyHandling(x)).toBe('PT48H');
  expect(legacyHandling({ ...x, error: 'Nie odczytano ceny' })).toBeNull();
  expect(legacyHandling({ ...x, delivery_date: null })).toBeNull();
});
