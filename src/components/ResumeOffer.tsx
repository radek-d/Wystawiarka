'use client';
// Okno wznowienia zakończonej oferty: nowa cena, czas wysyłki z Amazona i liczba sztuk do zatwierdzenia.
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { ConfirmDialog, Pill } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ALERTS_CHANGED } from '@/components/useUnreadAlerts';
import { handlingLabel } from '@/lib/amazonDelivery';
import type { ResumeData } from '@/lib/offerResume';
import { loadResumeDialog, quotePrice, resumeOffer } from '@/lib/priceActions';
import type { PriceQuote } from '@/lib/priceChange';
import { formatPct, formatPLN } from '@/lib/pricingCalculator';
import { parseDecimal } from '@/lib/pricingSchema';

export function ResumeButton({ offerId }: { offerId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<ResumeData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [price, setPrice] = useState('');
  const [stock, setStock] = useState('');
  const [quoted, setQuoted] = useState<{ price: number; q?: PriceQuote; error?: string } | null>(null);
  const [legacyConsent, setLegacyConsent] = useState(false);
  const [acceptBelow, setAcceptBelow] = useState(false);

  const value = parseDecimal(price);
  const quote = quoted?.price === value ? quoted : null;
  const below = quote?.q && !quote.q.meetsThreshold;

  async function load() {
    setData(null); setLoadError(null); setQuoted(null); setLegacyConsent(false); setAcceptBelow(false);
    const r = await loadResumeDialog(offerId).catch(() => ({ ok: false as const, error: 'Brak połączenia z serwerem' }));
    if (!r.ok) { setLoadError(r.error); return; }
    setData(r.data);
    setPrice((r.data.suggested ?? r.data.price).toFixed(2).replace('.', ','));
    setStock(String(r.data.stock || 1));
  }

  useEffect(() => {
    if (!open || !data || !(value > 0)) return;
    let stale = false;
    const t = setTimeout(async () => {
      const r = await quotePrice([offerId], value);
      if (!stale) setQuoted(r.ok ? { price: value, q: r.quotes[offerId] } : { price: value, error: r.error });
    }, 500);
    return () => { stale = true; clearTimeout(t); };
  }, [open, data, offerId, value]);

  const row = (k: string, v: React.ReactNode) => <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{k}</dt><dd className="text-right">{v}</dd></div>;

  return (
    <>
      <Button size="sm" onClick={() => { setOpen(true); void load(); }}>Wznów ofertę</Button>
      <ConfirmDialog open={open} onOpenChange={setOpen} title="Wznowić ofertę w Allegro?" description={data?.title}
        confirmLabel={data ? `Wznów ofertę (${data.accountName})` : 'Wznów ofertę'}
        onConfirm={async () => {
          if (!data) return loadError ?? 'Dane jeszcze się wczytują';
          if (!quote?.q) return quote?.error ?? 'Poczekaj na przeliczenie marży dla tej ceny';
          const err = await resumeOffer({
            offerId, price: value, stock: Number(stock), legacyConsent, acceptBelow,
            seen: { price: data.price, purchaseGross: data.purchaseGross, handlingTo: data.handlingTo },
          });
          router.refresh();
          if (err) return err;
          toast.success(`${data.accountName}: oferta ${data.allegroOfferId} jest znów aktywna`);
          window.dispatchEvent(new Event(ALERTS_CHANGED));
          return null;
        }}>
        {!data && !loadError && <p className="text-muted-foreground" role="status">Wczytywanie oferty z Allegro…</p>}
        {loadError && <p className="text-bad" role="alert">{loadError}</p>}
        {data && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor={`resume-price-${offerId}`}>Cena brutto (zł)</Label>
                <Input id={`resume-price-${offerId}`} inputMode="decimal" value={price} onChange={(e) => { setPrice(e.target.value); setAcceptBelow(false); }} />
              </div>
              <div>
                <Label htmlFor={`resume-stock-${offerId}`}>Liczba sztuk</Label>
                <Input id={`resume-stock-${offerId}`} type="number" min={1} step={1} value={stock} onChange={(e) => setStock(e.target.value)} />
              </div>
            </div>
            {quote?.error && <p className="text-bad" role="alert">{quote.error}</p>}
            <dl className="space-y-1 rounded-lg border p-3">
              <div className="mb-1 flex flex-wrap items-center gap-2"><b>{data.accountName}</b><span className="text-xs text-muted-foreground">AL {data.allegroOfferId}</span>{data.legacy && <Pill tone="warn">Stara oferta</Pill>}</div>
              {row('Cena', <>{formatPLN(data.price)} → <b>{value > 0 ? formatPLN(value) : '—'}</b></>)}
              {row('Czas wysyłki', <>{handlingLabel(data.handling)} → <b>{handlingLabel(data.handlingTo)}</b></>)}
              {row('Liczba sztuk', <>{data.stock} → <b>{stock || '—'}</b></>)}
              {row('Koszt zakupu', <>{formatPLN(data.purchaseGross)}{data.costReadAt && <span className="text-muted-foreground"> · {new Date(data.costReadAt).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw', dateStyle: 'short', timeStyle: 'short' })}</span>}</>)}
              {row('Marża i zarobek', quote?.q ? <span className={below ? 'text-bad' : 'text-ok'}>{formatPct(quote.q.marginPct)} · {formatPLN(quote.q.profitNet)}</span> : '—')}
              {quote?.q && row('Wymagane', `${quote.q.requiredMarginPct}% i min. ${formatPLN(quote.q.minProfitNet)}`)}
            </dl>
            {!data.fullAccess && <p className="text-bad">Ofertę może wznowić szefostwo lub administrator.</p>}
            {below && data.fullAccess && (
              <label className="flex items-start gap-2 rounded-lg border border-bad/40 p-2">
                <input type="checkbox" className="mt-1" checked={acceptBelow} onChange={(e) => setAcceptBelow(e.target.checked)} /> <span>Potwierdzam cenę poniżej progu marży</span>
              </label>
            )}
            {data.legacy && (
              <label className="flex items-start gap-2 rounded-lg border border-bad/40 p-2">
                <input type="checkbox" className="mt-1" checked={legacyConsent} onChange={(e) => setLegacyConsent(e.target.checked)} />
                <span>Zgadzam się na zmianę i wznowienie <b>starej oferty spoza Wystawiarki</b> (AL {data.allegroOfferId}) w Allegro.</span>
              </label>
            )}
          </div>
        )}
      </ConfirmDialog>
    </>
  );
}
