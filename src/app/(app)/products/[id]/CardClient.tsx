'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ConfirmDialog, Pill } from '@/components/common';
import { readOfferAmazonNow, readSourceNow } from '@/components/DeliveryRefresher';
import { formatPLN } from '@/lib/pricingCalculator';
import { addSource, endSource, findOffersToLink, linkOffer, saveProductCard, setPrimarySource, unlinkOffer, type LinkCandidate } from '../actions';

export type CardValues = { name: string; model: string; variant: string; ean: string; packQuantity: number };

export function CardForm({ id, saved }: { id: string; saved: CardValues }) {
  const router = useRouter();
  const [v, setV] = useState({ ...saved, packQuantity: String(saved.packQuantity) });
  const [busy, setBusy] = useState(false);
  const field = (key: keyof typeof v, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <div><Label htmlFor={key}>{label}</Label><Input id={key} value={v[key]} onChange={(e) => setV({ ...v, [key]: e.target.value })} {...props} /></div>
  );
  return (
    <form className="space-y-3" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true);
      const r = await saveProductCard(id, { ...v, packQuantity: Number(v.packQuantity) });
      setBusy(false);
      if (!r.ok) { toast.error(r.error); return; }
      toast.success('Zapisano kartę produktu');
      router.refresh();
    }}>
      {field('name', 'Nazwa', { required: true, maxLength: 300 })}
      <div className="grid gap-3 sm:grid-cols-2">
        {field('model', 'Model', { maxLength: 120 })}
        {field('variant', 'Wariant (kolor, rozmiar)', { maxLength: 200 })}
        {field('ean', 'EAN', { inputMode: 'numeric', pattern: '\\d{8,14}', title: '8–14 cyfr' })}
        {field('packQuantity', 'Sztuk w opakowaniu', { inputMode: 'numeric', required: true, pattern: '[1-9]\\d*', title: 'Liczba całkowita od 1' })}
      </div>
      <Button type="submit" variant="outline" disabled={busy}>Zapisz dane karty</Button>
    </form>
  );
}

export function LinkOffer({ productId, productName, initial }: { productId: string; productName: string; initial: LinkCandidate | null }) {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [found, setFound] = useState<LinkCandidate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<LinkCandidate | null>(initial);
  const [confirmed, setConfirmed] = useState(false);
  return (
    <div className="space-y-3">
      <form className="flex flex-wrap items-end gap-2" onSubmit={async (e) => {
        e.preventDefault();
        const r = await findOffersToLink(q);
        setError(r.ok ? null : r.error);
        setFound(r.ok ? r.offers : null);
      }}>
        <div className="min-w-60 flex-1">
          <Label htmlFor="link-q">Dodaj ofertę tego samego produktu</Label>
          <Input id="link-q" value={q} placeholder="Numer oferty lub fragment nazwy" onChange={(e) => setQ(e.target.value)} />
        </div>
        <Button type="submit" variant="outline">Szukaj</Button>
      </form>
      {error && <p role="alert" className="text-sm text-bad">{error}</p>}
      {found?.length === 0 && <p className="text-sm text-muted-foreground">Nie ma takiej oferty bez karty produktu.</p>}
      {!!found?.length && (
        <ul className="divide-y rounded-lg border">
          {found.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              <Pill>{o.accountName}</Pill>
              <span className="min-w-0 flex-1">{o.title} <span className="text-muted-foreground">AL {o.allegroOfferId}{o.priceGross != null && ` · ${formatPLN(o.priceGross)}`}</span></span>
              <Button size="sm" variant="outline" onClick={() => { setPicked(o); setConfirmed(false); }}>Powiąż</Button>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog open={!!picked} onOpenChange={(o) => { if (!o) setPicked(null); }} title="Powiązać ofertę z tą kartą?" confirmLabel="Powiąż ofertę"
        description={picked ? `${picked.accountName} · AL ${picked.allegroOfferId}` : undefined}
        onConfirm={async () => {
          const r = await linkOffer(productId, picked!.id, confirmed);
          if (!r.ok) return r.error;
          toast.success('Powiązano ofertę');
          setFound(null);
          router.replace(`/products/${productId}`);
          router.refresh();
          return null;
        }}>
        <p><b>Karta:</b> {productName}</p>
        <p><b>Oferta:</b> {picked?.title}</p>
        <label className="flex items-start gap-2 rounded-lg border p-2">
          <input type="checkbox" className="mt-1" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
          <span>Potwierdzam: to ten sam model, wariant i liczba sztuk w opakowaniu.</span>
        </label>
        <p className="text-muted-foreground">Po powiązaniu cenę ofert na obu kontach można zmienić jednym zatwierdzeniem. W Allegro nic się teraz nie zmienia.</p>
      </ConfirmDialog>
    </div>
  );
}

export function UnlinkButton({ productId, offerId, label }: { productId: string; offerId: string; label: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>Odłącz</Button>
      <ConfirmDialog open={open} onOpenChange={setOpen} title="Odłączyć ofertę od karty?" description={label} confirmLabel="Odłącz ofertę"
        onConfirm={async () => {
          const r = await unlinkOffer(productId, offerId);
          if (!r.ok) return r.error;
          router.refresh();
          return null;
        }}>
        <p>Oferta zostaje w rejestrze i w Allegro bez zmian. Jej ceny nie będzie można zmienić razem z tą parą.</p>
      </ConfirmDialog>
    </>
  );
}

export function AddSource({ productId }: { productId: string }) {
  const router = useRouter();
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true);
      const r = await addSource(productId, url);
      setBusy(false);
      if (!r.ok) { toast.error(r.error); return; }
      setUrl('');
      toast.success('Dodano źródło zapasowe');
      router.refresh();
    }}>
      <div className="min-w-60 flex-1">
        <Label htmlFor="src-url">Dodaj link Amazon jako zapasowy</Label>
        <Input id="src-url" value={url} placeholder="https://www.amazon.pl/dp/…" onChange={(e) => setUrl(e.target.value)} />
      </div>
      <Button type="submit" variant="outline" disabled={busy || !url.trim()}>Dodaj</Button>
    </form>
  );
}

export function SourceActions({ productId, source, offerCount, canDecide }: {
  productId: string; source: { id: string; url: string; role: string; price: number | null }; offerCount: number; canDecide: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [endOld, setEndOld] = useState(false);
  const [busy, setBusy] = useState(false);
  if (source.role === 'primary') return null;
  return (
    <div className="flex flex-wrap justify-end gap-1">
      {source.role === 'backup' && (
        <Button size="sm" variant="ghost" disabled={busy} onClick={async () => {
          setBusy(true);
          const r = await readSourceNow(source.id, source.url);
          setBusy(false);
          (r.ok ? toast.success : toast.warning)(r.message);
          router.refresh();
        }}>{busy ? 'Odczyt…' : 'Odczytaj cenę'}</Button>
      )}
      {canDecide && <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Ustaw jako główne</Button>}
      {canDecide && source.role === 'backup' && (
        <Button size="sm" variant="ghost" onClick={async () => {
          const r = await endSource(productId, source.id);
          if (!r.ok) toast.error(r.error);
          router.refresh();
        }}>Zakończ</Button>
      )}
      <ConfirmDialog open={open} onOpenChange={setOpen} title="Zmienić główne źródło Amazon?" description={source.url} confirmLabel="Zmień źródło"
        onConfirm={async () => {
          const r = await setPrimarySource(productId, source.id, endOld);
          if (!r.ok) return r.error;
          toast.success('Zmieniono główne źródło. Odczytuję cenę z nowej karty.');
          router.refresh();
          void (async () => {
            for (const id of r.offerIds) {
              const x = await readOfferAmazonNow(id, r.url);
              if (!x.ok) { toast.warning(x.message); break; }
            }
            router.refresh();
          })();
          return null;
        }}>
        <p>Koszt zakupu ofert na tej karcie (liczba ofert: {offerCount}) będzie liczony z tego linku{source.price != null && ` (ostatnio ${formatPLN(source.price)})`}. Ceny w Allegro się nie zmienią. Jeśli marża spadnie poniżej progu, propozycja nowej ceny trafi do Alertów.</p>
        <p>Sprawdź, czy nowa karta Amazon pokazuje ten sam model, wariant i liczbę sztuk.</p>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={endOld} onChange={(e) => setEndOld(e.target.checked)} /> Poprzednia karta Amazon już nie działa — oznacz ją jako zakończoną
        </label>
      </ConfirmDialog>
    </div>
  );
}
