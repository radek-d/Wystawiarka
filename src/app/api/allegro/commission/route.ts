// Prowizja Allegro dla kategorii i ceny (kalkulator Allegro, D4) oraz sugerowana cena z końcówką ,99.
import { z } from 'zod';
import { commissionPreview } from '@/lib/allegroClient';
import { calculate, meetsThreshold, requiredMargin } from '@/lib/pricingCalculator';
import { pricingSettings, suggestPrice99 } from '@/lib/pricingServer';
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
    const settings = await pricingSettings();
    const { thresholds, deliveryFeeGross, minProfitNet } = settings;

    const commissionGross = await commissionPreview(b.account, b.categoryId, b.priceGross);
    const result = b.purchaseGross != null
      ? calculate({ saleGross: b.priceGross, purchaseGross: b.purchaseGross, commissionGross, deliveryFeeGross })
      : null;

    let suggestion = null;
    if (b.suggest && b.purchaseGross != null) suggestion = await suggestPrice99(b.account, b.categoryId, b.purchaseGross, settings);

    return Response.json({
      commissionGross, deliveryFeeGross, result,
      requiredMarginPct: requiredMargin(b.priceGross, thresholds), minProfitNet,
      meetsThreshold: result ? meetsThreshold(b.priceGross, result, thresholds, minProfitNet) : null,
      suggestion, source: 'allegro_offer_fee_preview', readAt: new Date().toISOString(),
    });
  } catch (e) {
    return errorResponse(e);
  }
}

