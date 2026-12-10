'use client';
import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button, buttonVariants } from '@/components/ui/button';
import { ConfirmDialog, DraftStatus, EmptyState, Pill } from '@/components/common';
import { DRAFT_STATUS } from '@/lib/status';
import { formatPct, formatPLN } from '@/lib/pricingCalculator';
import { approveDrafts, checkAllegroState, deleteDraft, returnForFix, type ItemResult } from './actions';

export type QueueRow = {
  id: string; status: string; title: string | null; category: string | null; price: number | null;
  marginPct: number | null; meetsThreshold: boolean | null; requiredMarginPct: number | null;
  imageCount: number; reviewed: boolean; missing: string[]; offerId: string | null; lastError: string | null;
  updatedAt: string; author: string; amazonUrl: string | null; canDelete: boolean;
};

const TABS = [
  { key: 'decide', label: 'Do decyzji', statuses: ['PENDING_APPROVAL'] },
  { key: 'edit', label: 'W edycji', statuses: ['DRAFT', 'NEEDS_FIX'] },
  { key: 'allegro', label: 'W Allegro', statuses: ['APPROVED', 'CREATING', 'CREATED_INACTIVE', 'PENDING_PUBLISH', 'ACTIVE', 'UNCERTAIN', 'ERROR'] },
  { key: 'all', label: 'Wszystkie', statuses: null },
] as const;

const REASONS = { images: 'Zdjęcia', category: 'Kategoria', parameters: 'Parametry', price: 'Cena', content: 'Treść opisu', other: 'Inne' } as const;

export function DraftsQueue({ rows, accountName }: { rows: QueueRow[]; accountName: string }) {
  const router = useRouter();
  const [tab, setTab] = useState<(typeof TABS)[number]['key']>('decide');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [approving, setApproving] = useState<QueueRow[] | null>(null);
  const [returning, setReturning] = useState<QueueRow | null>(null);
  const [deleting, setDeleting] = useState<QueueRow | null>(null);
  const [reason, setReason] = useState<keyof typeof REASONS>('images');
  const [results, setResults] = useState<Record<string, ItemResult>>({});
  const [pending, start] = useTransition();

  const visible = useMemo(() => {
    const t = TABS.find((x) => x.key === tab)!;
    return t.statuses ? rows.filter((r) => (t.statuses as readonly string[]).includes(r.status)) : rows;
  }, [rows, tab]);
  const ready = (r: QueueRow) => r.status === 'PENDING_APPROVAL' && r.missing.length === 0;
  const chosen = rows.filter((r) => selected.has(r.id) && ready(r));

  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" className="flex flex-wrap gap-1">
          {TABS.map((t) => {
            const count = t.statuses ? rows.filter((r) => (t.statuses as readonly string[]).includes(r.status)).length : rows.length;
            return (
              <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}
                className={`rounded-lg border px-3 py-1.5 text-sm ${tab === t.key ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'}`}>
                {t.label} ({count})
              </button>
            );
          })}
        </div>
        <div className="ml-auto flex gap-2">
          <Link href="/lister" className={buttonVariants({ variant: 'outline' })}>Nowa oferta</Link>
          <Button disabled={chosen.length === 0} onClick={() => setApproving(chosen)}>Akceptuj zaznaczone ({chosen.length})</Button>
        </div>
      </div>

      {visible.length === 0 ? <EmptyState title="Brak szkiców w tym widoku" /> : (
        <ul className="space-y-2">
          {visible.map((r) => {
            const res = results[r.id];
            return (
              <li key={r.id} className="rounded-xl border bg-background p-3">
                <div className="flex flex-wrap items-start gap-3">
                  {r.status === 'PENDING_APPROVAL' && (
                    <input type="checkbox" className="mt-1 size-4" aria-label={`Zaznacz ${r.title ?? 'szkic'}`} disabled={!ready(r)}
                      checked={selected.has(r.id)} onChange={() => toggle(r.id)} />
                  )}
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link href={`/lister?draft=${r.id}`} className="font-medium hover:underline">{r.title || 'Szkic bez tytułu'}</Link>
                      <DraftStatus status={r.status} />
                      {r.offerId && <Pill tone="ok">Oferta {r.offerId}</Pill>}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {accountName} · {r.author} · {new Date(r.updatedAt).toLocaleString('pl-PL')}
                      {r.category && <> · {r.category}</>}
                      {r.amazonUrl && <> · <a href={r.amazonUrl} target="_blank" rel="noreferrer" className="underline">Amazon</a></>}
                    </p>
                    <div className="flex flex-wrap gap-2 text-xs">
                      <span>{r.price != null ? formatPLN(r.price) : 'Brak ceny'}</span>
                      {r.marginPct != null && (
                        <Pill tone={r.meetsThreshold ? 'ok' : 'bad'}>Marża {formatPct(r.marginPct)}{r.meetsThreshold === false && ` (próg ${r.requiredMarginPct}% i min. 10 zł zarobku)`}</Pill>
                      )}
                      <Pill tone={r.reviewed ? 'ok' : 'warn'}>{r.imageCount} zdj. · {r.reviewed ? 'przejrzane' : 'bez przeglądu'}</Pill>
                    </div>
                    {r.missing.length > 0 && <p className="text-xs text-warn">Brakuje: {r.missing.join(', ')}</p>}
                    {(res?.error || r.lastError) && <p role="alert" className="text-xs text-bad">{res?.error ?? r.lastError}</p>}
                    {!res?.error && DRAFT_STATUS[r.status]?.hint && <p className="text-xs text-muted-foreground">Następny krok: {DRAFT_STATUS[r.status].hint}</p>}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {r.status === 'PENDING_APPROVAL' && (
                      <>
                        <Button size="sm" disabled={!ready(r)} onClick={() => setApproving([r])}>Akceptuj</Button>
                        <Button size="sm" variant="outline" onClick={() => setReturning(r)}>Do poprawy</Button>
                      </>
                    )}
                    {['APPROVED', 'CREATING', 'UNCERTAIN'].includes(r.status) && (
                      <Button size="sm" variant="outline" disabled={pending} onClick={() => start(async () => {
                        const x = await checkAllegroState(r.id);
                        setResults((p) => ({ ...p, [r.id]: x }));
                        if (x.ok) toast.success(x.status === 'CREATED_INACTIVE' ? `Utworzono ofertę ${x.offerId} (nieaktywna)` : 'Allegro wciąż przetwarza ofertę');
                        router.refresh();
                      })}>{r.status === 'APPROVED' ? 'Utwórz w Allegro' : 'Sprawdź stan w Allegro'}</Button>
                    )}
                    {['DRAFT', 'NEEDS_FIX', 'ERROR'].includes(r.status) && (
                      <Link href={`/lister?draft=${r.id}`} className={buttonVariants({ size: 'sm', variant: 'outline' })}>Otwórz</Link>
                    )}
                    {r.canDelete && <Button size="sm" variant="ghost" className="text-bad" onClick={() => setDeleting(r)}>Usuń</Button>}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmDialog open={!!approving} onOpenChange={(o) => !o && setApproving(null)}
        title={approving && approving.length > 1 ? `Akceptacja ${approving.length} szkiców` : 'Akceptacja szkicu'}
        description={`Po akceptacji oferty zostaną utworzone w Allegro na koncie ${accountName} jako nieaktywne. Aktywacja to osobna decyzja.`}
        confirmLabel={`Akceptuj i utwórz na koncie ${accountName}`}
        onConfirm={async () => {
          const list = approving ?? [];
          const out = await approveDrafts(list.map((r) => ({ id: r.id, updatedAt: r.updatedAt, price: r.price! })));
          setResults((p) => ({ ...p, ...Object.fromEntries(out.map((x) => [x.id, x])) }));
          setSelected(new Set());
          const ok = out.filter((x) => x.ok).length;
          if (ok) toast.success(`Zaakceptowano ${ok} z ${out.length}`);
          if (ok < out.length) toast.error(`${out.length - ok} szkiców wymaga uwagi — szczegóły przy pozycjach`);
          router.refresh();
          return null;
        }}>
        <p>Konto docelowe: <b>{accountName}</b> · liczba ofert: <b>{approving?.length}</b></p>
        <ul className="max-h-64 space-y-1 overflow-y-auto">
          {approving?.map((r) => (
            <li key={r.id} className="rounded border p-2">
              <p className="font-medium">{r.title}</p>
              <p className="text-xs text-muted-foreground">{r.category} · {r.price != null && formatPLN(r.price)} · marża {formatPct(r.marginPct)} · {r.imageCount} zdj. (przejrzane)</p>
              {r.meetsThreshold === false && <p className="text-xs text-bad">Marża poniżej progu {r.requiredMarginPct}% lub zarobek na czysto poniżej 10 zł</p>}
            </li>
          ))}
        </ul>
      </ConfirmDialog>

      <ConfirmDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)} title="Usunąć szkic?"
        description={`${deleting?.title || 'Szkic bez tytułu'} · konto ${accountName}. Szkic i jego zdjęcia zostaną usunięte na stałe, bez możliwości przywrócenia.`}
        confirmLabel="Usuń szkic" destructive
        onConfirm={async () => {
          const r = await deleteDraft(deleting!.id);
          if (!r.ok) return r.error ?? 'Nie udało się usunąć szkicu';
          toast.success('Usunięto szkic');
          router.refresh();
          return null;
        }} />

      <ConfirmDialog open={!!returning} onOpenChange={(o) => !o && setReturning(null)} title="Zwróć szkic do poprawy"
        description={returning?.title ?? undefined} confirmLabel="Zwróć do poprawy" destructive
        onConfirm={async () => {
          const r = await returnForFix(returning!.id, reason);
          if (!r.ok) return r.error ?? 'Nie udało się zwrócić szkicu';
          toast.success('Szkic zwrócony do poprawy');
          router.refresh();
          return null;
        }}>
        <fieldset className="space-y-1">
          <legend className="mb-1 font-medium">Powód</legend>
          {Object.entries(REASONS).map(([k, label]) => (
            <label key={k} className="flex items-center gap-2">
              <input type="radio" name="reason" value={k} checked={reason === k} onChange={() => setReason(k as keyof typeof REASONS)} /> {label}
            </label>
          ))}
        </fieldset>
      </ConfirmDialog>
    </div>
  );
}
