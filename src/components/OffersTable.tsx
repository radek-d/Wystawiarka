import Link from 'next/link';
import { Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatPLN, formatPct } from '@/lib/pricingCalculator';
import { OFFER_LIMITS, type OfferFilter, type OfferRow } from '@/lib/offers';
import { allegroImage, safeHttpsUrl } from '@/lib/safeUrl';
import { deliveryDayLabel, handlingLabel } from '@/lib/amazonDelivery';
import { Pill } from '@/components/common';
import { buttonVariants } from '@/components/ui/button';
import { AutoSubmit } from '@/components/AutoSubmit';
import { TopScroll } from '@/components/TopScroll';
import { EditOfferButton, ReadAmazonButton, RemoveOfferButton } from '@/app/(app)/offers/OfferActions';
import { ArchiveButton, ProductCardButton } from '@/app/(app)/offers/archive/ArchiveActions';
import { OfferPreview } from '@/components/OfferPreview';

export const OFFER_STATUS: Record<string, { label: string; tone: 'ok' | 'neutral' | 'warn' }> = {
  ACTIVE: { label: 'Aktywna', tone: 'ok' }, INACTIVE: { label: 'Nieaktywna', tone: 'warn' }, ENDED: { label: 'Zakończona', tone: 'neutral' },
};

const initials = (s: string | null) => (s ?? '—').slice(0, 2).toUpperCase();
const select = 'h-9 rounded-lg border bg-background px-3 text-sm';

export function OfferFilters({ categories, value }: { categories: string[]; value: OfferFilter }) {
  return (
    <form key={`${value.q ?? ''}|${value.cat ?? ''}|${value.status ?? ''}|${value.sort ?? ''}|${value.limit ?? ''}`} role="search" className="flex flex-wrap gap-2">
      <label className="relative min-w-60 flex-1">
        <span className="sr-only">Szukaj ofert</span>
        <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
        <input name="q" defaultValue={value.q} placeholder="Szukaj po nazwie lub numerze" className={cn(select, 'w-full pl-9')} />
      </label>
      <AutoSubmit name="cat" defaultValue={value.cat ?? ''} label="Kategoria" className={select}
        options={[['', 'Wszystkie kategorie'], ...categories.map((c) => [c, c] as [string, string])]} />
      <AutoSubmit name="status" defaultValue={value.status ?? ''} label="Status" className={select}
        options={[['', 'Wszystkie statusy'], ...Object.entries(OFFER_STATUS).map(([k, v]) => [k, v.label] as [string, string])]} />
      <AutoSubmit name="sort" defaultValue={value.sort ?? ''} label="Sortowanie" className={select}
        options={[['', 'Od najnowszych'], ['sold', 'Najlepiej sprzedające się'], ['margin', 'Najniższa marża'], ['name', 'Nazwa A–Z']]} />
      <AutoSubmit name="limit" defaultValue={value.limit ?? ''} label="Liczba wyświetlanych ofert" className={select}
        options={[['', value.q ? 'Pokaż 50' : 'Pokaż 10'], ...OFFER_LIMITS.filter((n) => n !== (value.q ? 50 : 10)).map((n) => [String(n), n === 1000 ? 'Pokaż do 1000 (wolniej)' : `Pokaż ${n}`] as [string, string])]} />
    </form>
  );
}

export function OffersTable({ rows, web, soldKnown = true, remove, edit }: { rows: OfferRow[]; web: string; soldKnown?: boolean; remove?: { accountName: string }; edit?: { accountName: string } }) {
  return (
    <TopScroll>
      <table className="w-full text-sm">
        <thead className="bg-muted/60 text-left text-xs text-muted-foreground">
          <tr>
            <th className="px-5 py-3 font-medium">Oferta Allegro</th><th className="px-3 py-3 font-medium">Kategoria</th>
            <th className="px-3 py-3 font-medium" title="Sztuki sprzedane w ostatnich 30 dniach według Allegro">Sprzedane 30 dni</th>
            <th className="px-3 py-3 font-medium">Cena Allegro</th><th className="px-3 py-3 font-medium">Wysyłka Allegro</th>
            <th className="px-3 py-3 font-medium">Cena Amazon</th><th className="px-3 py-3 font-medium">Dostawa Amazon</th>
            <th className="px-3 py-3 font-medium">Prowizja</th><th className="px-3 py-3 font-medium">Marża</th>
            <th className="px-3 py-3 font-medium">Status</th><th className="px-5 py-3"><span className="sr-only">Działania</span></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((o) => {
            const s = OFFER_STATUS[o.status ?? ''] ?? { label: o.status ?? '—', tone: 'neutral' as const };
            const amazonHref = safeHttpsUrl(o.amazonUrl);
            return (
              <tr key={o.id} className="border-t">
                <td className="px-5 py-3">
                  <div className="min-w-0">
                    <OfferPreview o={o} web={web} status={s}>
                      {o.imageUrl
                        // eslint-disable-next-line @next/next/no-img-element -- miniatura 128 px z serwera zdjęć Allegro (oryginał waży ~0,4 MB)
                        ? <img src={allegroImage(o.imageUrl, 's128')!} alt="" loading="lazy" className="size-9 shrink-0 rounded-lg border bg-white object-contain" />
                        : <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-xs font-bold text-primary">{initials(o.topCategory)}</span>}
                      <span className="truncate font-semibold hover:underline">{o.title}</span>
                    </OfferPreview>
                    <div className="min-w-0 pl-12">
                      <p className="text-xs text-muted-foreground">
                        <a href={`${web}/oferta/${o.allegroOfferId}`} target="_blank" rel="noreferrer" className="hover:underline">AL {o.allegroOfferId}</a>
                        {' '}
                        {amazonHref
                          ? <a href={amazonHref} target="_blank" rel="noreferrer" className="font-medium text-primary hover:underline">Amazon</a>
                          : <span className="text-warn">brak linku Amazon</span>}
                      </p>
                    </div>
                  </div>
                </td>
                <td className="px-3 py-3">{o.category ?? '—'}</td>
                <td className="px-3 py-3 whitespace-nowrap tabular-nums">{soldKnown ? `${o.sold30d} szt.` : '—'}</td>
                <td className="px-3 py-3 whitespace-nowrap">{o.priceGross != null ? formatPLN(o.priceGross) : '—'}</td>
                <td className="px-3 py-3 whitespace-nowrap">{o.handlingTime ? handlingLabel(o.handlingTime) : '—'}</td>
                <td className="px-3 py-3 whitespace-nowrap" title={o.purchaseReadAt ? `Odczyt amazon.pl: ${new Date(o.purchaseReadAt).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' })}` : undefined}>
                  {o.purchaseGross != null ? formatPLN(o.purchaseGross) : '—'}
                  {o.amazonUrl && o.status !== 'DELETED' && <ReadAmazonButton id={o.id} url={o.amazonUrl} />}
                  {o.purchaseReadAt && <span className="block text-xs text-muted-foreground">{new Date(o.purchaseReadAt).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>}
                </td>
                <td className="px-3 py-3 whitespace-nowrap" title={o.deliveryReadAt ? `Odczyt amazon.pl: ${new Date(o.deliveryReadAt).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' })}` : undefined}>
                  {o.deliveryDate ? deliveryDayLabel(o.deliveryDate) : o.deliveryMissing ? <span className="text-warn">brak terminu</span> : '—'}
                </td>
                <td className="px-3 py-3 whitespace-nowrap">{o.commissionPct != null ? formatPct(o.commissionPct) : '—'}</td>
                <td className={cn('px-3 py-3 font-semibold whitespace-nowrap', o.marginPct == null ? 'text-muted-foreground' : o.belowThreshold ? 'text-bad' : 'text-ok')}>
                  {o.marginPct != null ? formatPct(o.marginPct) : 'Brak danych'}
                </td>
                <td className="px-3 py-3"><Pill tone={s.tone}>{s.label}</Pill></td>
                <td className="px-5 py-3 text-right whitespace-nowrap">
                  {edit && <EditOfferButton id={o.id} offerId={o.allegroOfferId} title={o.title} accountName={edit.accountName} ended={o.status === 'ENDED'} />}
                  {!edit && o.draftId && <Link href={`/lister?draft=${o.draftId}`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>Edytuj</Link>}
                  {edit && <ProductCardButton id={o.id} />}
                  {remove && <ArchiveButton id={o.id} offerId={o.allegroOfferId} title={o.title} status={o.status} accountName={remove.accountName} />}
                  {remove && <RemoveOfferButton id={o.id} offerId={o.allegroOfferId} title={o.title} status={o.status} accountName={remove.accountName} legacy={!o.draftId} />}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TopScroll>
  );
}
