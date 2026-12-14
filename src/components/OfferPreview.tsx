'use client';
// Podgląd oferty z rejestru: duże zdjęcie i najważniejsze dane po kliknięciu miniatury lub tytułu.
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { buttonVariants } from '@/components/ui/button';
import { Pill } from '@/components/common';
import { deliveryDayLabel, handlingLabel } from '@/lib/amazonDelivery';
import { formatPLN, formatPct } from '@/lib/pricingCalculator';
import { safeHttpsUrl } from '@/lib/safeUrl';
import type { Tone } from '@/lib/status';

export type PreviewOffer = {
  allegroOfferId: string; title: string; imageUrl: string | null; category: string | null; priceGross: number | null;
  handlingTime: string | null; purchaseGross: number | null; purchaseReadAt: string | null; deliveryDate: string | null; deliveryMissing: boolean;
  commissionPct: number | null; marginPct: number | null; belowThreshold: boolean; amazonUrl: string | null; draftId: string | null;
};

/** Zdjęcia Allegro mają wersje rozmiarowe w ścieżce (/original/, /s128/, /s720/…). */
export const allegroImage = (url: string | null, size: 's128' | 's720') => url?.replace(/^(https:\/\/a\.allegroimg\.com\/)[^/]+\//, `$1${size}/`) ?? null;
const when = (iso: string) => new Date(iso).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });

export function OfferPreview({ o, web, status, children }: { o: PreviewOffer; web: string; status: { label: string; tone: Tone }; children: ReactNode }) {
  const amazonHref = safeHttpsUrl(o.amazonUrl);
  const rows: [string, ReactNode][] = [
    ['Cena Allegro', o.priceGross != null ? formatPLN(o.priceGross) : '—'],
    ['Cena Amazon', o.purchaseGross != null ? <>{formatPLN(o.purchaseGross)}{o.purchaseReadAt && <span className="text-muted-foreground"> · odczyt {when(o.purchaseReadAt)}</span>}</> : '—'],
    ['Marża', o.marginPct != null ? <span className={o.belowThreshold ? 'font-semibold text-bad' : 'font-semibold text-ok'}>{formatPct(o.marginPct)}{o.belowThreshold && ' — poniżej progu'}</span> : 'Brak danych'],
    ['Prowizja', o.commissionPct != null ? formatPct(o.commissionPct) : '—'],
    ['Wysyłka Allegro', o.handlingTime ? handlingLabel(o.handlingTime) : '—'],
    ['Dostawa Amazon', o.deliveryDate ? deliveryDayLabel(o.deliveryDate) : o.deliveryMissing ? <span className="text-warn">brak terminu</span> : '—'],
    ['Kategoria', o.category ?? '—'],
  ];
  return (
    <Dialog>
      <DialogTrigger className="flex min-w-0 cursor-zoom-in items-center gap-3 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {children}
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="pr-6 leading-snug">{o.title}</DialogTitle>
          <DialogDescription className="flex flex-wrap items-center gap-2">AL {o.allegroOfferId} <Pill tone={status.tone}>{status.label}</Pill></DialogDescription>
        </DialogHeader>
        <div className="grid gap-5 md:grid-cols-[1.1fr_1fr]">
          {o.imageUrl
            // eslint-disable-next-line @next/next/no-img-element -- zdjęcie z serwera Allegro, bez optymalizacji Next
            ? <img src={allegroImage(o.imageUrl, 's720')!} alt={o.title} className="aspect-square w-full rounded-xl border bg-white object-contain" />
            : <div className="grid aspect-square place-items-center rounded-xl border text-muted-foreground">Brak zdjęcia</div>}
          <dl className="space-y-2 self-start">
            {rows.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4 border-b pb-2 last:border-0">
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="text-right">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="flex flex-wrap gap-2">
          <a href={`${web}/oferta/${o.allegroOfferId}`} target="_blank" rel="noreferrer" className={buttonVariants({ variant: 'outline', size: 'sm' })}>Otwórz w Allegro</a>
          {amazonHref
            ? <a href={amazonHref} target="_blank" rel="noreferrer" className={buttonVariants({ variant: 'outline', size: 'sm' })}>Karta Amazon</a>
            : <span className="self-center text-xs text-warn">Brak linku Amazon — dopisz go przyciskiem „Edytuj”.</span>}
          {o.draftId && <Link href={`/lister?draft=${o.draftId}`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>Otwórz szkic</Link>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
