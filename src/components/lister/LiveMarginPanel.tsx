'use client';
// Kalkulator szkicu: prowizja z Allegro dla kategorii i ceny, zysk i marża według arkusza, próg i sugerowana cena ,99.
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Missing, Pill } from '@/components/common';
import { api, ApiError } from '@/lib/clientApi';
import { formatPct, formatPLN, type CalcResult } from '@/lib/pricingCalculator';

type Resp = {
  commissionGross: number; deliveryFeeGross: number; result: CalcResult | null; requiredMarginPct: number; meetsThreshold: boolean | null;
  suggestion: null | { priceGross: number; commissionGross: number; result: CalcResult; requiredMarginPct: number };
  readAt: string;
};

export function LiveMarginPanel({ accountId, categoryId, purchaseGross, price, onPrice, editable }: {
  accountId: string; categoryId: string | null; purchaseGross: number | null; price: number | null; onPrice: (p: number | null) => void; editable: boolean;
}) {
  const [data, setData] = useState<Resp | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [text, setText] = useState(price != null ? String(price).replace('.', ',') : '');

  useEffect(() => {
    if (!categoryId || !price) return;
    const t = setTimeout(() => {
      setLoading(true);
      setError(null);
      api<Resp>('/api/allegro/commission', { json: { account: accountId, categoryId, priceGross: price, purchaseGross } })
        .then(setData).catch((e) => { setData(null); setError(e instanceof ApiError ? e.message : 'Brak wyceny prowizji'); })
        .finally(() => setLoading(false));
    }, 600);
    return () => clearTimeout(t);
  }, [accountId, categoryId, price, purchaseGross]);

  async function suggest() {
    if (!categoryId || purchaseGross == null) return;
    setLoading(true);
    setError(null);
    try {
      const r = await api<Resp>('/api/allegro/commission', { json: { account: accountId, categoryId, priceGross: price || Math.max(purchaseGross, 1), purchaseGross, suggest: true } });
      if (!r.suggestion) { setError('Nie znaleziono ceny spełniającej próg marży'); return; }
      onPrice(r.suggestion.priceGross);
      setText(r.suggestion.priceGross.toFixed(2).replace('.', ','));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Nie udało się wyliczyć ceny');
    } finally {
      setLoading(false);
    }
  }

  const r = data?.result;
  const row = (label: string, v: string, strong = false) => (
    <div className="flex justify-between gap-2"><dt className="text-muted-foreground">{label}</dt><dd className={strong ? 'font-semibold' : ''}>{v}</dd></div>
  );

  return (
    <section className="space-y-3 rounded-xl border bg-background p-4" aria-labelledby="calc-h" aria-busy={loading}>
      <h2 id="calc-h" className="font-medium">Cena i marża</h2>
      <div>
        <Label htmlFor="price">Cena sprzedaży brutto (PLN)</Label>
        <Input id="price" inputMode="decimal" value={text} disabled={!editable}
          onChange={(e) => {
            setText(e.target.value);
            const n = Number(e.target.value.replace(',', '.'));
            onPrice(e.target.value && Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null);
          }} />
        {!price && <Missing>cena</Missing>}
      </div>
      <Button size="sm" variant="outline" className="w-full" disabled={!editable || loading || !categoryId || purchaseGross == null} onClick={suggest}>
        Zaproponuj najniższą cenę z końcówką ,99
      </Button>
      {!categoryId && <p className="text-xs text-muted-foreground">Brak wyceny: prowizja zależy od zatwierdzonej kategorii.</p>}
      {purchaseGross == null && <Missing>koszt zakupu (w sekcji produktu)</Missing>}
      {error && <p role="alert" className="text-sm text-bad">{error}</p>}
      {loading && <p className="text-xs text-muted-foreground">Przeliczanie z prowizją Allegro…</p>}

      {data && categoryId && price && (
        <dl className="space-y-1 text-sm">
          {row('Prowizja Allegro', `${formatPLN(data.commissionGross)}${price ? ` (${formatPct((data.commissionGross / price) * 100)})` : ''}`)}
          {row('Koszt kuriera (bez kuriera)', formatPLN(data.deliveryFeeGross))}
          {purchaseGross != null && row('Koszt zakupu', formatPLN(purchaseGross))}
          {r && (
            <>
              {row('VAT końcowy', formatPLN(r.vatFinal))}
              {row('Zarobek przed podatkiem', formatPLN(r.profitBeforeTax))}
              {row('Zarobek na czysto', formatPLN(r.profitNet), true)}
              {row('Marża', formatPct(r.marginPct), true)}
            </>
          )}
          <div className="pt-1">
            {data.meetsThreshold == null ? null : data.meetsThreshold
              ? <Pill tone="ok">Spełnia próg {data.requiredMarginPct}%</Pill>
              : <Pill tone="bad">Poniżej progu {data.requiredMarginPct}%</Pill>}
          </div>
          <p className="text-xs text-muted-foreground">Prowizja z kalkulatora Allegro, odczyt {new Date(data.readAt).toLocaleTimeString('pl-PL')}.</p>
        </dl>
      )}
    </section>
  );
}
