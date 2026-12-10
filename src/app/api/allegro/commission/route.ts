// Prowizja Allegro dla kategorii i ceny (kalkulator Allegro, D4) oraz sugerowana cena z końcówką ,99.
import { z } from 'zod';
import { commissionPreview } from '@/lib/allegroClient';
import { calculate, DEFAULT_THRESHOLDS, meetsThreshold, requiredMargin } from '@/lib/pricingCalculator';
import { pricingSettings } from '@/lib/pricingServer';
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
 * Najniższa cena X,99 spełniająca próg własnego przedziału. Prowizję dla każdej sprawdzanej ceny
 * podaje Allegro, więc szukamy binarnie (marża rośnie z ceną w obrębie przedziału), a potem sprawdzamy granice 500/1000 zł.
 */
async function suggest(account: string, categoryId: string, purchaseGross: number, deliveryFeeGross: number, thresholds: typeof DEFAULT_THRESHOLDS) {
  const cache = new Map<number, number>();
  const commissionAt = async (p: number) => {
    if (!cache.has(p)) cache.set(p, await commissionPreview(account, categoryId, p));
    return cache.get(p)!;
  };
  const ok = async (p: number) => {
    const r = calculate({ saleGross: p, purchaseGross, commissionGross: await commissionAt(p), deliveryFeeGross });
    return meetsThreshold(p, r, thresholds) ? r : null;
  };
  const price = (n: number) => Math.round((n + 0.99) * 100) / 100;
  // shortcut: zakładamy, że w obrębie przedziału marża nie maleje wraz z ceną (prawda dla prowizji procentowej z progami).
  const brackets = [...thresholds].sort((a, b) => a.fromGross - b.fromGross);
  for (let i = 0; i < brackets.length; i++) {
    const from = Math.max(Math.floor(brackets[i].fromGross), Math.floor(purchaseGross));
    const to = i + 1 < brackets.length ? Math.floor(brackets[i + 1].fromGross) - 1 : Math.max(from, Math.floor(purchaseGross * 5) + 100);
    if (price(to) < brackets[i].fromGross || from > to) continue;
    if (!(await ok(price(to)))) continue;
    let lo = from, hi = to;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (await ok(price(mid))) hi = mid; else lo = mid + 1;
    }
    const p = price(lo);
    const result = (await ok(p))!;
    return { priceGross: p, commissionGross: cache.get(p)!, result, requiredMarginPct: requiredMargin(p, thresholds), checks: cache.size };
  }
  return null;
}
