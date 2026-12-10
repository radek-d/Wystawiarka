// Prowizja Allegro dla kategorii i ceny (kalkulator Allegro, D4) oraz sugerowana cena z końcówką ,99.
import { z } from 'zod';
import { commissionPreview } from '@/lib/allegroClient';
import { calculate, DEFAULT_THRESHOLDS, meetsThreshold, requiredMargin } from '@/lib/pricingCalculator';
import { pricingSettings } from '@/lib/pricingServer';
import { lowestPrice99 } from '@/lib/priceSearch';
import { errorResponse, readJson, requireSession } from '@/lib/supabase';

const Body = z.object({
  account: z.uuid(),
  categoryId: z.string().regex(/^\d{1,12}$/),
  priceGross: z.number().positive().max(1_000_000),
  purchaseGross: z.number().nonnegative().max(1_000_000).nullish(),
  suggest: z.boolean().default(false),
});

export async function POST(req: Request) {
  try {
    const b = await readJson(req, Body);
    await requireSession({ accountId: b.account });
    const { thresholds, deliveryFeeGross } = await pricingSettings();

    const commissionGross = await commissionPreview(b.account, b.categoryId, b.priceGross);
    const result = b.purchaseGross != null
      ? calculate({ saleGross: b.priceGross, purchaseGross: b.purchaseGross, commissionGross, deliveryFeeGross })
      : null;

    let suggestion = null;
    if (b.suggest && b.purchaseGross != null) suggestion = await suggest(b.account, b.categoryId, b.purchaseGross, deliveryFeeGross, thresholds);

    return Response.json({
      commissionGross, deliveryFeeGross, result,
      requiredMarginPct: requiredMargin(b.priceGross, thresholds),
      meetsThreshold: result ? meetsThreshold(b.priceGross, result, thresholds) : null,
      suggestion, source: 'allegro_offer_fee_preview', readAt: new Date().toISOString(),
    });
  } catch (e) {
    return errorResponse(e);
  }
}

/**
 * Najniższa cena X,99 spełniająca próg własnego przedziału i minimalny zarobek na czysto (MIN_PROFIT_NET). Prowizję dla każdej sprawdzanej ceny
 * podaje Allegro; wyszukiwanie z wykrywaniem skoków prowizji jest w lowestPrice99.
 */
async function suggest(account: string, categoryId: string, purchaseGross: number, deliveryFeeGross: number, thresholds: typeof DEFAULT_THRESHOLDS) {
  // Cache obietnic: równoległe sprawdzenia tej samej ceny dzielą jedno zapytanie do Allegro.
  const cache = new Map<number, Promise<number>>();
  const commissionAt = (p: number) => {
    if (!cache.has(p)) cache.set(p, commissionPreview(account, categoryId, p));
    return cache.get(p)!;
  };
  const s = await lowestPrice99({ purchaseGross, commissionAt, deliveryFeeGross, thresholds });
  return s && { ...s, checks: cache.size };
}
