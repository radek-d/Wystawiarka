'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { CheckCheck, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { ALERT_TYPES, type Alert } from '@/lib/alerts';
import { Pill } from '@/components/common';
import { KeepPriceButton, PriceButton, RejectButton } from '@/components/PriceChange';
import { Button } from '@/components/ui/button';
import { ALERTS_CHANGED } from '@/components/useUnreadAlerts';
import { cn } from '@/lib/utils';
import { markAlerts } from './actions';

/** Wiersze alertów z zaznaczaniem. Oznaczenie jako przeczytane zmienia tylko stan odczytu tej osoby, nie ofertę ani propozycję ceny. */
export function AlertsList({ rows, accountId, web }: { rows: Alert[]; accountId: string; web: string }) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const chosen = rows.filter((r) => selected.has(r.id));
  const unread = chosen.filter((r) => !r.read);
  const read = chosen.filter((r) => r.read);

  async function mark(items: Alert[], asRead: boolean) {
    setBusy(true);
    const err = await markAlerts({ accountId, read: asRead, items: items.map((a) => ({ id: a.id, version: a.version })) }).catch(() => 'Brak połączenia z serwerem');
    setBusy(false);
    if (err) { toast.error(err); return; }
    setSelected(new Set());
    window.dispatchEvent(new Event(ALERTS_CHANGED));
    router.refresh();
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-t px-5 py-3">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4" checked={chosen.length === rows.length}
            ref={(el) => { if (el) el.indeterminate = chosen.length > 0 && chosen.length < rows.length; }}
            onChange={() => setSelected(chosen.length === rows.length ? new Set() : new Set(rows.map((r) => r.id)))} />
          Zaznacz wszystkie widoczne ({rows.length})
        </label>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {busy && <Loader2 className="size-4 animate-spin" aria-label="Zapisywanie" />}
          <Button size="sm" variant="outline" disabled={busy || !unread.length} onClick={() => void mark(unread, true)}>
            <CheckCheck className="mr-1 size-3.5" /> Oznacz jako przeczytane ({unread.length})
          </Button>
          <Button size="sm" variant="ghost" disabled={busy || !read.length} onClick={() => void mark(read, false)}>Oznacz jako nieprzeczytane ({read.length})</Button>
        </div>
      </div>
      <ul className="divide-y border-t">
        {rows.map((a) => {
          const t = ALERT_TYPES[a.type];
          return (
            <li key={a.id} className={cn('flex flex-wrap items-start gap-3 px-5 py-3', !a.read && 'bg-primary/5')}>
              <input type="checkbox" className="mt-1 size-4" aria-label={`Zaznacz alert: ${a.title}`} checked={selected.has(a.id)}
                onChange={() => setSelected((s) => { const n = new Set(s); if (n.has(a.id)) n.delete(a.id); else n.add(a.id); return n; })} />
              <div className="min-w-0 flex-1 basis-60 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  {!a.read && <Pill tone="info">Nowy</Pill>}
                  <Pill tone={t.tone}>{t.label}</Pill>
                  <span className={cn('break-words', a.read ? 'font-medium' : 'font-semibold')}>{a.title}</span>
                  {a.price?.proposal?.status === 'open' && <Pill tone="info">Czeka na decyzję</Pill>}
                  {a.price?.proposal?.status === 'rejected' && <Pill>Propozycja odrzucona</Pill>}
                  {a.price?.proposal?.status === 'sending' && <Pill tone="warn">Wysyłanie ceny</Pill>}
                </div>
                <p className="text-sm text-muted-foreground">{a.message}</p>
                <p className="text-xs text-muted-foreground">
                  {new Date(a.at).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' })}
                  {a.offerId && <> · <a href={`${web}/oferta/${a.offerId}`} target="_blank" rel="noreferrer" className="hover:underline">AL {a.offerId}</a></>}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {a.price?.keep != null && <KeepPriceButton offerId={a.price.offerRowId} price={a.price.keep} />}
                {a.price && <PriceButton offerId={a.price.offerRowId} label="Sprawdź i zmień cenę" variant={a.price.keep != null ? 'outline' : 'default'} />}
                {a.price?.proposal?.status === 'open' && <RejectButton proposalId={a.price.proposal.id} title={a.title} />}
                {a.draftId && <Link href={`/lister?draft=${a.draftId}`} className="text-sm underline">Otwórz szkic</Link>}
                {!a.read && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void mark([a], true)}>Przeczytane</Button>}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
