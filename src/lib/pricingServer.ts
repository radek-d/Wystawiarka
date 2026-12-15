import 'server-only';
import { cache } from 'react';
// Kalkulacja po stronie serwera: prowizja z Allegro (D4) + ustawienia cennika + silnik z pricingCalculator.
import { commissionPreview } from '@/lib/allegroClient';
import { calculate, DEFAULT_THRESHOLDS, meetsThreshold, MIN_PROFIT_NET, requiredMargin, type CalcResult, type MarginThreshold } from '@/lib/pricingCalculator';
import { lowestPrice99 } from '@/lib/priceSearch';
import { supabaseServer } from '@/lib/supabase';

export type PricingSettings = { thresholds: MarginThreshold[]; deliveryFeeGross: number; minProfitNet: number };

export const pricingSettings = cache(async (): Promise<PricingSettings> => {
  const sb = await supabaseServer();
  const { data } = await sb.from('pricing_settings').select('delivery_fee_gross, thresholds, min_profit_net').maybeSingle();
  return {
    thresholds: (data?.thresholds as MarginThreshold[] | undefined) ?? DEFAULT_THRESHOLDS,
    deliveryFeeGross: Number(data?.delivery_fee_gross ?? 0),
    minProfitNet: Number(data?.min_profit_net ?? MIN_PROFIT_NET),
  };
});

export type CalculationSnapshot = {
  version: 1;
  input: { saleGross: number; purchaseGross: number; commissionGross: number; deliveryFeeGross: number; categoryId: string };
  result: CalcResult;
  requiredMarginPct: number;
  minProfitNet?: number;
  meetsThreshold: boolean;
  commissionSource: 'allegro_offer_fee_preview';
  calculatedAt: string;
};

/** Migawka kalkulacji zapisywana przy szkicu (wejście, wynik, źródło prowizji, czas). */
export async function calculationSnapshot(accountId: string, categoryId: string, saleGross: number, purchaseGross: number): Promise<CalculationSnapshot> {
  const { thresholds, deliveryFeeGross, minProfitNet } = await pricingSettings();
  const commissionGross = await commissionPreview(accountId, categoryId, saleGross);
  const result = calculate({ saleGross, purchaseGross, commissionGross, deliveryFeeGross });
  return {
    version: 1,
    input: { saleGross, purchaseGross, commissionGross, deliveryFeeGross, categoryId },
    result,
    requiredMarginPct: requiredMargin(saleGross, thresholds),
    minProfitNet,
    meetsThreshold: meetsThreshold(saleGross, result, thresholds, minProfitNet),
    commissionSource: 'allegro_offer_fee_preview',
    calculatedAt: new Date().toISOString(),
  };
}

/**
 * Najniższa cena X,99 spełniająca próg własnego przedziału i minimalny zarobek na czysto. Prowizję dla każdej sprawdzanej ceny
 * podaje Allegro; wyszukiwanie z wykrywaniem skoków prowizji jest w lowestPrice99.
 */
export async function suggestPrice99(account: string, categoryId: string, purchaseGross: number, settings: PricingSettings) {
  // Cache obietnic: równoległe sprawdzenia tej samej ceny dzielą jedno zapytanie do Allegro.
  const memo = new Map<number, Promise<number>>();
  const commissionAt = (p: number) => {
    if (!memo.has(p)) memo.set(p, commissionPreview(account, categoryId, p));
    return memo.get(p)!;
  };
  const sug = await lowestPrice99({ purchaseGross, commissionAt, ...settings });
  return sug && { ...sug, checks: memo.size };
}
