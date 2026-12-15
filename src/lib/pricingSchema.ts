// Walidacja ustawień cen (formularz i akcja serwera).
import { z } from 'zod';

export const PricingInput = z.object({
  thresholds: z.array(z.object({ fromGross: z.number().min(0).max(1_000_000), minMarginPct: z.number().min(0).max(90) })).min(1).max(10)
    .refine((t) => t[0].fromGross === 0, 'Pierwszy przedział musi zaczynać się od 0 zł')
    .refine((t) => t.every((x, i) => i === 0 || x.fromGross > t[i - 1].fromGross), 'Kwoty „od” muszą rosnąć w kolejnych wierszach'),
  minProfitNet: z.number('Podaj minimalny zarobek').min(0).max(10_000),
  deliveryFeeGross: z.number('Podaj koszt kuriera').min(0).max(1_000),
});
export type PricingValues = z.infer<typeof PricingInput>;

/** Kwota lub procent wpisane po polsku („12,50”); puste lub błędne = NaN. */
export const parseDecimal = (v: string) => (v.trim() ? Number(v.replace(/\s/g, '').replace(',', '.')) : NaN);

/** Pierwszy dzień bieżącego miesiąca w czasie polskim (RRRR-MM-01). */
export const warsawMonth = (now = new Date()) =>
  `${new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit' }).format(now)}-01`;
