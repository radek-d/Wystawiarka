'use client';
// Źródło produktu: link Amazon z importem, powiązane szkice i oferty, ręczne wklejenie danych i koszt zakupu.
import { useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { DraftStatus, Missing, Pill } from '@/components/common';
import { api, ApiError } from '@/lib/clientApi';
import { formatPLN } from '@/lib/pricingCalculator';
import { isExtensionReady, pingExtension, importViaExtension } from '@/lib/extensionBridge';
import { daysBetween, deliveryDayLabel, handlingLabel, handlingTimeFor, parseDeliveryDate, warsawDate } from '@/lib/amazonDelivery';

export type SourceState = {
  url: string;
  facts: { title: string; brand: string; bullets: string[]; description: string; specs: { name: string; value: string }[]; notes: string };
  gallery: string[];
  purchaseGross: number | null;
  purchaseReadAt: string | null;
  /** Przewidywana dostawa z amazon.pl; pending = odczytana w kreatorze, jeszcze niezapisana przy szkicu. */
  delivery: { text: string | null; date: string | null; readAt: string; error?: string | null; pending?: boolean } | null;
};

type Related = {
  drafts: { id: string; title: string | null; status: string; allegro_accounts: { name: string } | null }[];
  offers: { id: string; allegro_offer_id: string; title: string | null; status: string | null; allegro_accounts: { name: string } | null }[];
};
type ImportResponse = {
  link: { marketplace: string; asin: string; url: string };
  product: null | { title: string; brand: string | null; bullets: string[]; description: string; specs: { name: string; value: string }[];
    price: number | null; currency: string | null; images: string[]; readAt: string; deliveryText?: string | null };
  importError: null | { code: string; message: string };
  related: Related;
};

const specsToText = (s: SourceState['facts']['specs']) => s.map((x) => `${x.name}: ${x.value}`).join('\n');
const textToSpecs = (t: string) => t.split('\n').map((l) => l.split(/:\s*/)).filter((p) => p.length > 1 && p[0].trim())
  .map(([name, ...rest]) => ({ name: name.trim(), value: rest.join(': ').trim() }));

export function SourcePanel({ value, onChange, editable, draftId }: { value: SourceState; onChange: (v: SourceState) => void; editable: boolean; draftId: string | null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [related, setRelated] = useState<Related | null>(null);
  const [showManual, setShowManual] = useState(!!(value.facts.description || value.facts.bullets.length || draftId));
  const [specsText, setSpecsText] = useState(specsToText(value.facts.specs));
  const set = (patch: Partial<SourceState['facts']>) => onChange({ ...value, facts: { ...value.facts, ...patch } });

  async function importUrl() {
    setBusy(true);
    setError(null);
    try {
      let r = await api<ImportResponse>('/api/amazon/import', { json: { url: value.url } });
      // Amazon blokuje odczyt z serwera — wtedy czytamy kartę przez wtyczkę w przeglądarce użytkownika (jak w kolejce szkiców).
      if (!r.product && (isExtensionReady() || (await pingExtension(1500)))) {
        try {
          const extensionProduct = await importViaExtension(value.url);
          r = await api<ImportResponse>('/api/amazon/import', { json: { url: value.url, extensionProduct } });
        } catch (e) {
          r = { ...r, importError: { code: 'EXTENSION', message: e instanceof Error ? e.message : 'Wtyczka nie odczytała karty' } };
        }
      }
      setRelated(r.related);
      if (r.product) {
        const p = r.product;
        const pln = p.currency === 'PLN' && p.price != null;
        onChange({
          url: r.link.url,
          facts: { title: p.title, brand: p.brand ?? '', bullets: p.bullets, description: p.description, specs: p.specs, notes: value.facts.notes },
          gallery: p.images,
          purchaseGross: pln ? p.price : value.purchaseGross,
          purchaseReadAt: pln ? p.readAt : value.purchaseReadAt,
          // undefined = odczyt z serwera albo stara wtyczka bez terminu dostawy: zostaje poprzedni termin.
          delivery: p.deliveryText === undefined ? value.delivery
            : { text: p.deliveryText, date: parseDeliveryDate(p.deliveryText, p.readAt), readAt: p.readAt, pending: true },
        });
        setSpecsText(specsToText(p.specs));
        if (!pln) setError(p.price == null ? 'Nie odczytano ceny z karty — wpisz koszt zakupu ręcznie.' : `Cena w walucie ${p.currency} — obsługujemy tylko zakupy w PLN (wpisz koszt ręcznie).`);
      } else {
        onChange({ ...value, url: r.link.url });
        setError(`${(r.importError?.message ?? 'Import nie powiódł się').replace(/\.$/, '')}. Przenieś dane z otwartej karty przez wtyczkę albo wklej je ręcznie poniżej.`);
      }
      setShowManual(true);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Import nie powiódł się');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 rounded-xl border bg-background p-4" aria-labelledby="src-h">
      <h2 id="src-h" className="font-medium">1. Produkt źródłowy</h2>
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="flex-1">
          <Label htmlFor="amazon-url" className="sr-only">Link Amazon</Label>
          <Input id="amazon-url" placeholder="Wklej link do produktu Amazon" value={value.url} disabled={!editable}
            onChange={(e) => onChange({ ...value, url: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' && value.url) importUrl(); }} />
        </div>
        <Button onClick={importUrl} disabled={!editable || busy || !value.url.trim()}>{busy ? 'Importowanie…' : 'Importuj dane'}</Button>
        {!showManual && <Button variant="outline" onClick={() => setShowManual(true)}>Wpisz ręcznie</Button>}
      </div>
      {error && <p role="alert" className="rounded-md border border-warn/30 bg-warn-soft p-2 text-sm text-warn">{error}</p>}

      {related && (related.drafts.length > 0 || related.offers.length > 0) && (
        <div className="rounded-md border border-info/30 bg-info-soft p-2 text-sm">
          <p className="font-medium text-info">Ten produkt był już zapisany:</p>
          <ul className="mt-1 space-y-1">
            {related.offers.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center gap-2">
                <Pill tone="ok">Oferta {o.allegro_offer_id}</Pill>{o.allegro_accounts?.name} · {o.title}
              </li>
            ))}
            {related.drafts.filter((d) => d.id !== draftId).map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-2">
                <DraftStatus status={d.status} /> {d.allegro_accounts?.name} ·
                <Link className="underline" href={`/lister?draft=${d.id}`}>{d.title || 'Szkic bez tytułu'}</Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {showManual && (
        <div className="grid gap-3">
          <div>
            <Label htmlFor="f-title">Nazwa z karty produktu</Label>
            <Input id="f-title" value={value.facts.title} disabled={!editable} onChange={(e) => set({ title: e.target.value })} />
            {!value.facts.title && <Missing>nazwa produktu</Missing>}
          </div>
          <div>
            <Label htmlFor="f-brand">Marka (do parametrów, nie trafia do opisu)</Label>
            <Input id="f-brand" value={value.facts.brand} disabled={!editable} onChange={(e) => set({ brand: e.target.value })} />
          </div>
          <div>
            <Label htmlFor="f-bullets">Cechy (jedna w wierszu)</Label>
            <Textarea id="f-bullets" rows={5} value={value.facts.bullets.join('\n')} disabled={!editable}
              onChange={(e) => set({ bullets: e.target.value.split('\n') })} />
          </div>
          <div>
            <Label htmlFor="f-desc">Opis z karty produktu</Label>
            <Textarea id="f-desc" rows={4} value={value.facts.description} disabled={!editable} onChange={(e) => set({ description: e.target.value })} />
          </div>
          <div>
            <Label htmlFor="f-specs">Parametry (format „Nazwa: wartość”, jeden w wierszu)</Label>
            <Textarea id="f-specs" rows={4} value={specsText} disabled={!editable}
              onChange={(e) => { setSpecsText(e.target.value); set({ specs: textToSpecs(e.target.value) }); }} />
          </div>
          <div>
            <Label htmlFor="f-notes">Dane dodane przez pracownika</Label>
            <Textarea id="f-notes" rows={2} value={value.facts.notes} disabled={!editable} onChange={(e) => set({ notes: e.target.value })} />
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <div>
              <Label htmlFor="f-purchase">Koszt zakupu brutto (PLN)</Label>
              <Input id="f-purchase" inputMode="decimal" disabled={!editable}
                value={value.purchaseGross ?? ''} onChange={(e) => {
                  const n = Number(e.target.value.replace(',', '.'));
                  onChange({ ...value, purchaseGross: e.target.value === '' || !Number.isFinite(n) ? null : n, purchaseReadAt: new Date().toISOString() });
                }} />
              {value.purchaseGross == null && <Missing>koszt zakupu</Missing>}
            </div>
            <p className="self-end text-xs text-muted-foreground">
              {value.purchaseGross != null && <>Koszt {formatPLN(value.purchaseGross)}{value.purchaseReadAt && <>, odczyt {new Date(value.purchaseReadAt).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' })}</>}</>}
            </p>
          </div>
          <DeliveryLine delivery={value.delivery} />
        </div>
      )}
    </section>
  );
}

/** Przewidywana dostawa z amazon.pl i wynikający z niej czas wysyłki w Allegro. */
function DeliveryLine({ delivery }: { delivery: SourceState['delivery'] }) {
  if (!delivery) return <p className="text-xs text-muted-foreground">Przewidywana dostawa z Amazona: brak odczytu — kliknij „Importuj dane”.</p>;
  if (!delivery.date) {
    return <p className="text-xs text-warn">Przewidywana dostawa z Amazona: {delivery.error ?? 'brak terminu na amazon.pl (produkt może być niedostępny)'}.</p>;
  }
  const days = daysBetween(warsawDate(delivery.readAt), delivery.date);
  return (
    <p className="text-xs text-muted-foreground">
      Przewidywana dostawa z Amazona: <b className="text-foreground">{deliveryDayLabel(delivery.date)}</b> ({days === 0 ? 'dziś' : days === 1 ? 'jutro' : `za ${days} dni`})
      {' '}→ czas wysyłki w Allegro: <b className="text-foreground">{handlingLabel(handlingTimeFor(delivery.date, delivery.readAt))}</b>
      , odczyt {new Date(delivery.readAt).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' })}
    </p>
  );
}
