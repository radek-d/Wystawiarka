'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ConfirmDialog } from '@/components/common';
import { openProductCard } from '@/app/(app)/products/actions';
import { formatPLN } from '@/lib/pricingCalculator';
import { archiveOffer, compareArchived, restoreOffer, type ArchiveCompare } from './actions';

export function ArchiveButton({ id, offerId, title, status, accountName }: { id: string; offerId: string; title: string; status: string | null; accountName: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>Archiwizuj</Button>
      <ConfirmDialog open={open} onOpenChange={setOpen} title="Przenieść ofertę do archiwum?" description={`${title} · AL ${offerId} · konto ${accountName}`} confirmLabel="Przenieś do archiwum"
        onConfirm={async () => {
          const err = await archiveOffer(id, reason);
          if (err) return err;
          toast.success('Przeniesiono ofertę do archiwum');
          router.refresh();
          return null;
        }}>
        <p>Wpis zniknie z rejestru, a w Allegro nic się nie zmieni.{status === 'ACTIVE' && ' Oferta nadal będzie sprzedawać, a Wystawiarka dalej będzie pilnować jej marży.'}</p>
        <div><Label htmlFor={`why-${id}`}>Powód</Label><Input id={`why-${id}`} value={reason} maxLength={300} placeholder="np. koniec sezonu" onChange={(e) => setReason(e.target.value)} /></div>
      </ConfirmDialog>
    </>
  );
}

export function RestoreButton({ id, offerId, title, statusLabels }: { id: string; offerId: string; title: string; statusLabels: Record<string, string> }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<ArchiveCompare | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rows = data ? [
    ['Tytuł', data.then.title, data.now.title],
    ['Cena', data.then.price != null ? formatPLN(data.then.price) : '—', data.now.price != null ? formatPLN(data.now.price) : '—'],
    ['Stan', statusLabels[data.then.status ?? ''] ?? '—', statusLabels[data.now.status ?? ''] ?? '—'],
  ] : [];
  return (
    <>
      <Button size="sm" variant="outline" onClick={async () => {
        setOpen(true); setData(null); setError(null);
        const r = await compareArchived(id);
        if (r.ok) setData(r.compare); else setError(r.error);
      }}>Przywróć do rejestru</Button>
      <ConfirmDialog open={open} onOpenChange={setOpen} title="Przywrócić ofertę do rejestru?" description={`${title} · AL ${offerId}`} confirmLabel="Przywróć do rejestru"
        onConfirm={async () => {
          if (!data) return error ?? 'Poczekaj na odczyt z Allegro';
          const err = await restoreOffer(id);
          if (err) return err;
          toast.success('Przywrócono ofertę do rejestru');
          router.refresh();
          return null;
        }}>
        {!data && !error && <p role="status" className="text-muted-foreground">Sprawdzam aktualny stan w Allegro…</p>}
        {error && <p role="alert" className="text-bad">{error}</p>}
        {data && (
          <table className="w-full">
            <thead className="text-left text-xs text-muted-foreground"><tr><th /><th className="py-1 pr-2 font-medium">Przy archiwizacji</th><th className="py-1 font-medium">Teraz w Allegro</th></tr></thead>
            <tbody>{rows.map(([k, a, b]) => <tr key={k} className="border-t align-top"><td className="py-1 pr-2 text-muted-foreground">{k}</td><td className="py-1 pr-2">{a}</td><td className={a === b ? 'py-1' : 'py-1 font-semibold text-warn'}>{b}</td></tr>)}</tbody>
          </table>
        )}
        <p className="text-muted-foreground">Wróci ten sam wpis z linkami Amazon, kartą produktu i historią. Stan oferty w Allegro się nie zmieni — zakończona oferta nie zostanie wznowiona.</p>
      </ConfirmDialog>
    </>
  );
}

export function ProductCardButton({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button size="sm" variant="ghost" disabled={busy} onClick={async () => {
      setBusy(true);
      const r = await openProductCard(id);
      if (r.ok) { router.push(r.href); return; }
      setBusy(false);
      toast.error(r.error);
    }}>Karta</Button>
  );
}
