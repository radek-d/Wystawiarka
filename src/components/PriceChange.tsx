'use client';
// Okno zmiany ceny: aktualna cena z Allegro, koszt, marża przed i po, para na drugim koncie i świadome zatwierdzenie.
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ConfirmDialog, Pill } from '@/components/common';
import { approvePriceChange, keepAllegroPrice, loadPriceDialog, quotePrice, rejectProposal } from '@/lib/priceActions';
import type { PriceDialogData, PriceOffer, PriceQuote } from '@/lib/priceChange';
import { formatPct, formatPLN } from '@/lib/pricingCalculator';
import { parseDecimal } from '@/lib/pricingSchema';
import { UNAVAILABLE_PRICE } from '@/lib/priceRules';

const when = (iso: string) => new Date(iso).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw', dateStyle: 'short', timeStyle: 'short' });

function Margin({ q }: { q: PriceQuote | null | undefined }) {
  if (!q) return <>—</>;
  return <span className={q.meetsThreshold ? 'text-ok' : 'text-bad'}>{formatPct(q.marginPct)} · {formatPLN(q.profitNet)}</span>;
}

/** initialPrice: cena z historii do przywrócenia albo sugerowana w alercie; bez niej okno proponuje najniższą cenę ,99 spełniającą próg. */
export function PriceButton({ offerId, label = 'Zmień cenę', initialPrice, variant = 'default', openWithSuggestion = false }: {
  /** Okno otwiera się od razu z wyliczoną ceną ,99 (po dopisaniu linku Amazon do starej oferty). */
  openWithSuggestion?: boolean;
  offerId: string; label?: string; initialPrice?: number; variant?: 'default' | 'outline' | 'ghost';
}) {
  const router = useRouter();
  const [open, setOpen] = useState(openWithSuggestion);
  const [data, setData] = useState<PriceDialogData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [price, setPrice] = useState('');
  const [both, setBoth] = useState(false);
  const [pairId, setPairId] = useState<string | null>(null);
  const [quotes, setQuotes] = useState<{ price: number; by: Record<string, PriceQuote> } | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [legacyConsent, setLegacyConsent] = useState(false);
  const [acceptBelow, setAcceptBelow] = useState(false);
  const request = useRef(0);

  const value = parseDecimal(price);
  const pair = both ? data?.pairs.find((p) => p.id === pairId) : undefined;
  const items: PriceOffer[] = data ? [data.offer, ...(pair ? [pair] : [])] : [];
  const ids = items.map((i) => i.id).join(',');
  const fresh = quotes && quotes.price === value ? quotes.by : null;
  const below = items.some((i) => fresh?.[i.id] && !fresh[i.id].meetsThreshold);
  const legacy = items.some((i) => i.legacy);

  async function load() {
    const req = ++request.current;
    setData(null); setLoadError(null); setQuotes(null); setLegacyConsent(false); setAcceptBelow(false);
    const r = await loadPriceDialog(offerId);
    if (req !== request.current) return;
    if (!r.ok) { setLoadError(r.error); return; }
    setData(r.data);
    setPairId(r.data.pairs.length === 1 ? r.data.pairs[0].id : null);
    // Ceny ustawionej w Allegro ani ceny z dobrą marżą nie podmieniamy podpowiedzią: nową kwotę wpisuje człowiek.
    const keep = !openWithSuggestion && (r.data.offer.manual || r.data.offer.now?.meetsThreshold);
    const start = initialPrice ?? (keep ? r.data.offer.currentPrice : r.data.suggested);
    setPrice(start != null ? start.toFixed(2).replace('.', ',') : '');
  }

  useEffect(() => {
    if (!openWithSuggestion) return;
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tylko przy pierwszym pokazaniu
  }, []);

  useEffect(() => {
    if (!open || !ids || !(value > 0)) return;
    let stale = false;
    const t = setTimeout(async () => {
      const r = await quotePrice(ids.split(','), value);
      if (stale) return;
      setQuoteError(r.ok ? null : r.error);
      setQuotes(r.ok ? { price: value, by: r.quotes } : null);
    }, 500);
    return () => { stale = true; clearTimeout(t); };
  }, [open, ids, value]);

  const row = (k: string, v: React.ReactNode) => <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{k}</dt><dd className="text-right">{v}</dd></div>;

  return (
    <>
      <Button size="sm" variant={variant} onClick={() => { setOpen(true); setBoth(false); void load(); }}>{label}</Button>
      <ConfirmDialog open={open} onOpenChange={setOpen} title={initialPrice != null ? `${label}?` : 'Zmiana ceny w Allegro'} description={data?.offer.title}
        confirmLabel={value > 0 && data ? `Zatwierdź ${formatPLN(value)} (${items.map((i) => i.accountName).join(' i ')})` : 'Zatwierdź'}
        onConfirm={async () => {
          if (!data) return loadError ?? 'Dane jeszcze się wczytują';
          if (!fresh) return quoteError ?? 'Poczekaj na przeliczenie marży dla tej ceny';
          if (both && !pair) return 'Wybierz ofertę na drugim koncie albo odznacz zmianę na obu kontach.';
          const r = await approvePriceChange({
            price: value, legacyConsent, acceptBelow,
            items: items.map((i) => ({ id: i.id, currentPrice: i.currentPrice, purchaseGross: i.purchaseGross! })),
          });
          router.refresh();
          if (!r.ok) {
            // Po częściowym powodzeniu albo zmianie danych okno pokazuje stan odczytany na nowo z Allegro.
            if (r.reload || r.results) await load();
            return r.error ?? 'Nie udało się zmienić ceny';
          }
          r.results?.forEach((x) => toast.success(`${x.accountName}: ${x.message}`));
          return null;
        }}>
        {!data && !loadError && <p className="text-muted-foreground" role="status">Wczytywanie aktualnej ceny z Allegro…</p>}
        {loadError && <p className="text-bad" role="alert">{loadError}</p>}
        {data && (
          <div className="space-y-4">
            <div>
              <Label htmlFor={`price-${offerId}`}>Nowa cena brutto (zł)</Label>
              <Input id={`price-${offerId}`} inputMode="decimal" value={price} onChange={(e) => { setPrice(e.target.value); setAcceptBelow(false); }} />
              <p className="mt-1 text-xs text-muted-foreground">
                {data.suggested != null ? `Najniższa cena ,99 spełniająca próg: ${formatPLN(data.suggested)}` : 'Nie znaleziono ceny ,99 spełniającej próg — wpisz cenę ręcznie.'}
              </p>
              {quoteError && <p className="text-xs text-bad" role="alert">{quoteError}</p>}
            </div>
            {data.pairs.length > 0 && (
              <div className="space-y-2">
                <label className="flex items-start gap-2">
                  <input type="checkbox" className="mt-1" checked={both} onChange={(e) => { setBoth(e.target.checked); setLegacyConsent(false); setAcceptBelow(false); }} />
                  <span>Zmień też cenę na drugim koncie ({data.pairs[0].accountName})</span>
                </label>
                {both && data.pairs.length > 1 && (
                  <select aria-label="Oferta na drugim koncie" className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm" value={pairId ?? ''} onChange={(e) => setPairId(e.target.value || null)}>
                    <option value="">Wybierz ofertę…</option>
                    {data.pairs.map((p) => <option key={p.id} value={p.id}>{p.title} · AL {p.allegroOfferId}</option>)}
                  </select>
                )}
              </div>
            )}
            {items.map((i) => {
              const q = fresh?.[i.id];
              return (
                <dl key={i.id} className="space-y-1 rounded-lg border p-3">
                  <div className="mb-1 flex flex-wrap items-center gap-2"><b>{i.accountName}</b><span className="text-xs text-muted-foreground">AL {i.allegroOfferId}</span>{i.legacy && <Pill tone="warn">Stara oferta</Pill>}</div>
                  {i.manual && <p className="text-warn">Tę cenę ustawiono w Allegro, poza Wystawiarką{i.manual.from != null && <> (wcześniej {formatPLN(i.manual.from)})</>}. Zmień ją tylko, jeśli to nie było celowe.</p>}
                  {row('Cena', <>{formatPLN(i.currentPrice)} → <b>{value > 0 ? formatPLN(value) : '—'}</b></>)}
                  {row('Koszt zakupu', <>{i.purchaseGross != null ? formatPLN(i.purchaseGross) : '—'}{i.costReadAt && <span className="text-muted-foreground"> · {when(i.costReadAt)}</span>}</>)}
                  {row('Marża i zarobek teraz', <Margin q={i.now} />)}
                  {row('Marża i zarobek po zmianie', <Margin q={q} />)}
                  {q && row('Prowizja po zmianie', formatPLN(q.commissionGross))}
                  {q && row('Wymagane', `${q.requiredMarginPct}% i min. ${formatPLN(q.minProfitNet)}`)}
                  {i.costStale && value !== UNAVAILABLE_PRICE && <p className="text-warn">Odczyt ceny Amazon jest za stary. Odśwież go przed zatwierdzeniem.</p>}
                </dl>
              );
            })}
            {below && (data.fullAccess ? (
              <label className="flex items-start gap-2 rounded-lg border border-bad/40 p-2">
                <input type="checkbox" className="mt-1" checked={acceptBelow} onChange={(e) => setAcceptBelow(e.target.checked)} /> <span>Potwierdzam cenę poniżej progu marży</span>
              </label>
            ) : <p className="text-bad">Ta cena jest poniżej progu. Może ją zatwierdzić tylko szefostwo lub administrator.</p>)}
            {legacy && (
              <label className="flex items-start gap-2 rounded-lg border border-bad/40 p-2">
                <input type="checkbox" className="mt-1" checked={legacyConsent} onChange={(e) => setLegacyConsent(e.target.checked)} />
                <span>Zgadzam się na zmianę ceny <b>starej oferty spoza Wystawiarki</b> ({items.filter((i) => i.legacy).map((i) => `AL ${i.allegroOfferId}`).join(', ')}) w Allegro.</span>
              </label>
            )}
          </div>
        )}
      </ConfirmDialog>
    </>
  );
}

/** Odpowiedź „zostaw” na pytanie o cenę ustawioną w Allegro. Nic nie wysyła do Allegro. */
export function KeepPriceButton({ offerId, price }: { offerId: string; price: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button size="sm" variant="outline" disabled={busy} onClick={async () => {
      setBusy(true);
      const err = await keepAllegroPrice(offerId, price).catch(() => 'Brak połączenia z serwerem');
      setBusy(false);
      if (err) toast.error(err);
      else toast.success(`Cena ${formatPLN(price)} zostaje. Zapytam ponownie, gdy znów zmieni się w Allegro albo gdy nowy koszt zakupu da za niską marżę.`);
      router.refresh();
    }}>Zostaw {formatPLN(price)}</Button>
  );
}

export function RejectButton({ proposalId, title }: { proposalId: string; title: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Odrzuć</Button>
      <ConfirmDialog open={open} onOpenChange={setOpen} title="Odrzucić propozycję ceny?" description={title} confirmLabel="Odrzuć propozycję"
        onConfirm={async () => {
          const err = await rejectProposal(proposalId);
          if (err) return err;
          toast.success('Odrzucono propozycję. Cena w Allegro się nie zmieniła.');
          router.refresh();
          return null;
        }}>
        <p>Cena w Allegro zostaje bez zmian. Nowa propozycja pojawi się, gdy zmieni się koszt zakupu albo cena oferty.</p>
      </ConfirmDialog>
    </>
  );
}
