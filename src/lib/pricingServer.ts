import 'server-only';
import { cache } from 'react';
// Kalkulacja po stronie serwera: prowizja z Allegro (D4) + ustawienia cennika + silnik z pricingCalculator.
import { commissionPreview } from '@/lib/allegroClient';
import { calculate, DEFAULT_THRESHOLDS, meetsThreshold, requiredMargin, type CalcResult, type MarginThreshold } from '@/lib/pricingCalculator';
import { lowestPrice99 } from '@/lib/priceSearch';
import { supabaseServer } from '@/lib/supabase';

export const pricingSettings = cache(async () => {
  const sb = await supabaseServer();
  const { data } = await sb.from('pricing_settings').select('delivery_fee_gross, thresholds').maybeSingle();
  return {
    thresholds: (data?.thresholds as MarginThreshold[] | undefined) ?? DEFAULT_THRESHOLDS,
    deliveryFeeGross: Number(data?.delivery_fee_gross ?? 0),
  };
});

export type CalculationSnapshot = {
  version: 1;
  input: { saleGross: number; purchaseGross: number; commissionGross: number; deliveryFeeGross: number; categoryId: string };
  result: CalcResult;
  requiredMarginPct: number;
  meetsThreshold: boolean;
  commissionSource: 'allegro_offer_fee_preview';
  calculatedAt: string;
};

/** Migawka kalkulacji zapisywana przy szkicu (wejście, wynik, źródło prowizji, czas). */
export async function calculationSnapshot(accountId: string, categoryId: string, saleGross: number, purchaseGross: number): Promise<CalculationSnapshot> {
  const { thresholds, deliveryFeeGross } = await pricingSettings();
  const commissionGross = await commissionPreview(accountId, categoryId, saleGross);
  const result = calculate({ saleGross, purchaseGross, commissionGross, deliveryFeeGross });
  return {
    version: 1,
    input: { saleGross, purchaseGross, commissionGross, deliveryFeeGross, categoryId },
    result,
    requiredMarginPct: requiredMargin(saleGross, thresholds),
    meetsThreshold: meetsThreshold(saleGross, result, thresholds),
    commissionSource: 'allegro_offer_fee_preview',
    calculatedAt: new Date().toISOString(),
  };
}

/**
 * Najniższa cena X,99 spełniająca próg własnego przedziału i minimalny zarobek na czysto (MIN_PROFIT_NET). Prowizję dla każdej sprawdzanej ceny
 * podaje Allegro; wyszukiwanie z wykrywaniem skoków prowizji jest w lowestPrice99.
 */
export async function suggestPrice99(account: string, categoryId: string, purchaseGross: number, deliveryFeeGross: number, thresholds: MarginThreshold[]) {
  // Cache obietnic: równoległe sprawdzenia tej samej ceny dzielą jedno zapytanie do Allegro.
  const memo = new Map<number, Promise<number>>();
  const commissionAt = (p: number) => {
    if (!memo.has(p)) memo.set(p, commissionPreview(account, categoryId, p));
    return memo.get(p)!;
  };
  const sug = await lowestPrice99({ purchaseGross, commissionAt, deliveryFeeGross, thresholds });
  return sug && { ...sug, checks: memo.size };
}
