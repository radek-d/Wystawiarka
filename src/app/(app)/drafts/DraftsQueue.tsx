'use client';
import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronDown, ChevronUp, Loader2, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { Button, buttonVariants } from '@/components/ui/button';
import { ConfirmDialog, DraftStatus, EmptyState, Pill } from '@/components/common';
import { APPROVE_LIMIT, DRAFT_STATUS, QUICK_REVIEW_STATUSES } from '@/lib/status';
import { formatPct, formatPLN } from '@/lib/pricingCalculator';
import { safeHttpsUrl } from '@/lib/safeUrl';
import { approveDrafts, checkAllegroState, deleteDrafts, returnForFix, type ItemResult } from './actions';
import type { PickedCategory } from '@/components/lister/CategoryPicker';
import type { ParamValue } from '@/lib/allegroParams';
import type { OfferContent, ProductFacts } from '@/lib/offerContent';
import type { AutoQueueMeta } from '@/lib/autoQueueHelpers';
import { AutoQueuePanel, useAutoQueueRunner } from './AutoQueuePanel';
import { QuickReviewCard } from './QuickReviewCard';
import { deliveryDayLabel, handlingLabel } from '@/lib/amazonDelivery';

export type QueueRow = {
  id: string;
  status: string;
  title: string | null;
  categoryName: string | null;
  price: number | null;
  purchaseGross: number | null;
  marginPct: number | null;
  meetsThreshold: boolean | null;
  requiredMarginPct: number | null;
  imageCount: number;
  reviewed: boolean;
  missing: string[];
  offerId: string | null;
  lastError: string | null;
  /** Z jakim produktem katalogu i po czym Allegro połączyło utworzoną ofertę (ten sam EAN, zdjęcia, nowy produkt). */
  catalogMatch: { kind: 'ean' | 'photos' | 'new'; text: string } | null;
  updatedAt: string;
  author: string;
  amazonUrl: string | null;
  ean: string;
  category: PickedCategory | null;
  hasContent: boolean;
  content: OfferContent | null;
  facts: ProductFacts;
  parameters: ParamValue[];
  eanConflict: string | null;
  amazonGallery: string[];
  autoQueue: AutoQueueMeta | null;
  canDelete: boolean;
  mine: boolean;
  delivery: { delivery_date: string | null; handling_time: string | null; read_at: string | null; error: string | null } | null;
};



const TABS = [
  { key: 'decide', label: 'Do decyzji', statuses: ['PENDING_APPROVAL'] },
  { key: 'edit', label: 'W edycji', statuses: ['DRAFT', 'NEEDS_FIX'] },
  { key: 'allegro', label: 'W Allegro', statuses: ['APPROVED', 'CREATING', 'CREATED_INACTIVE', 'PENDING_PUBLISH', 'ACTIVE', 'UNCERTAIN', 'ERROR'] },
  { key: 'all', label: 'Wszystkie', statuses: null },
] as const;

const REASONS = { images: 'Zdjęcia', category: 'Kategoria', parameters: 'Parametry', price: 'Cena', content: 'Treść opisu', other: 'Inne' } as const;

const many = (rows: QueueRow[] | null) => (rows?.length ?? 0) > 1;

/** Szkice objęte działaniem, z linkiem Amazon tam, gdzie brak tytułu, żeby dało się je odróżnić. */
function DraftNames({ rows }: { rows: QueueRow[] | null }) {
  return (
    <ul className="max-h-64 space-y-1 overflow-y-auto">
      {rows?.map((r) => (
        <li key={r.id} className="rounded border p-2 break-words">
          {r.title || `Szkic bez tytułu${r.amazonUrl ? ` · ${r.amazonUrl}` : ''}`}{r.offerId && ` · oferta ${r.offerId}`}
        </li>
      ))}
    </ul>
  );
}

export function DraftsQueue({
  rows,
  account,
  aiEnabled,
  aiProvider,
  chatgpt,
}: {
  rows: QueueRow[];
  account: { id: string; name: string };
  aiEnabled: boolean;
  aiProvider?: 'claude' | 'gemini' | null;
  chatgpt: 'unconfigured' | 'disconnected' | 'ready';
}) {
  const router = useRouter();
  const [tab, setTab] = useState<(typeof TABS)[number]['key']>('decide');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [approving, setApproving] = useState<QueueRow[] | null>(null);
  const [returning, setReturning] = useState<QueueRow[] | null>(null);
  const [deleting, setDeleting] = useState<QueueRow[] | null>(null);
  const [reason, setReason] = useState<keyof typeof REASONS>('images');
  const [results, setResults] = useState<Record<string, ItemResult>>({});
  const [pending, start] = useTransition();

  const stored = useMemo(() => rows.map((r) => ({ draftId: r.id, url: safeHttpsUrl(r.amazonUrl), meta: r.autoQueue, mine: r.mine })), [rows]);
  const runner = useAutoQueueRunner({ accountId: account.id, aiEnabled, aiProvider, chatgpt, stored });

  const visible = useMemo(() => {
    const t = TABS.find((x) => x.key === tab)!;
    return t.statuses ? rows.filter((r) => (t.statuses as readonly string[]).includes(r.status)) : rows;
  }, [rows, tab]);
  const ready = (r: QueueRow) => r.status === 'PENDING_APPROVAL' && r.missing.length === 0;
  const canRetryAuto = (r: QueueRow) => {
    const aq = runner.liveStages[r.id] ?? r.autoQueue;
    return !!safeHttpsUrl(r.amazonUrl) && !!aq && (aq.state === 'error' || (aq.state !== 'ready' && !runner.liveStages[r.id])) && !runner.activeIds.includes(r.id);
  };
  // Działania obejmują tylko zaznaczone szkice widoczne w tej zakładce; każde bierze z nich te, których dotyczy.
  const chosen = visible.filter((r) => selected.has(r.id));
  const toApprove = chosen.filter(ready);
  const toReturn = chosen.filter((r) => r.status === 'PENDING_APPROVAL');
  const toRetry = chosen.filter(canRetryAuto);
  const toDelete = chosen.filter((r) => r.canDelete && !runner.activeIds.includes(r.id));

  /** Wynik działania na wielu szkicach: błędy przy pozycjach, które zostają zaznaczone. Przy jednym szkicu błąd zostaje w oknie. */
  const finish = (out: ItemResult[], done: string): string | null => {
    const failed = out.filter((x) => !x.ok);
    if (out.length === 1 && failed.length) return failed[0].error ?? 'Nie udało się wykonać działania';
    setResults((p) => ({ ...Object.fromEntries(Object.entries(p).filter(([id]) => !out.some((x) => x.id === id))), ...Object.fromEntries(failed.map((x) => [x.id, x])) }));
    setSelected(new Set(failed.map((x) => x.id)));
    if (failed.length < out.length) toast.success(`${done}: ${out.length - failed.length}`);
    if (failed.length) toast.error(`Nie udało się: ${failed.length}. Powód jest przy każdym szkicu.`);
    router.refresh();
    return null;
  };

  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleExpand = (id: string) => setExpanded((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div className="space-y-4">
      <AutoQueuePanel accountName={account.name} runner={runner} />

      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div role="tablist" className="flex flex-wrap gap-1">
            {TABS.map((t) => {
              const count = t.statuses ? rows.filter((r) => (t.statuses as readonly string[]).includes(r.status)).length : rows.length;
              return (
                <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => { setTab(t.key); setSelected(new Set()); }}
                  className={`rounded-lg border px-3 py-1.5 text-sm ${tab === t.key ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'}`}>
                  {t.label} ({count})
                </button>
              );
            })}
          </div>
          <div className="ml-auto flex flex-wrap gap-2">
            <Link href="/lister" className={buttonVariants({ variant: 'outline' })}>Nowa oferta</Link>
          </div>
        </div>

        {visible.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-background p-3">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-4" checked={chosen.length === visible.length}
                ref={(el) => { if (el) el.indeterminate = chosen.length > 0 && chosen.length < visible.length; }}
                onChange={() => setSelected(chosen.length === visible.length ? new Set() : new Set(visible.map((r) => r.id)))} />
              Zaznacz wszystkie widoczne ({visible.length})
            </label>
            {chosen.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
                <span className="text-sm text-muted-foreground">Zaznaczono: {chosen.length}</span>
                <Button size="sm" disabled={!toApprove.length} title={toApprove.length ? undefined : 'Żaden zaznaczony szkic nie jest gotowy do akceptacji'} onClick={() => setApproving(toApprove.slice(0, APPROVE_LIMIT))}>
                  {toApprove.length > APPROVE_LIMIT ? `Akceptuj pierwsze ${APPROVE_LIMIT} z ${toApprove.length}` : `Akceptuj (${toApprove.length})`}
                </Button>
                {toReturn.length > 0 && <Button size="sm" variant="outline" onClick={() => setReturning(toReturn)}>Do poprawy ({toReturn.length})</Button>}
                {toRetry.length > 0 && (
                  <Button size="sm" variant="outline" onClick={() => {
                    for (const r of toRetry) void runner.retryDraft(r.id, safeHttpsUrl(r.amazonUrl)!);
                    setSelected(new Set());
                  }}><RotateCcw className="mr-1 size-3.5" /> Ponów automat ({toRetry.length})</Button>
                )}
                {toDelete.length > 0 && <Button size="sm" variant="ghost" className="text-bad" onClick={() => setDeleting(toDelete)}>Usuń ({toDelete.length})</Button>}
              </div>
            )}
          </div>
        )}

        {visible.length === 0 ? <EmptyState title="Brak szkiców w tym widoku" /> : (
          <ul className="space-y-2">
            {visible.map((r) => {
              const res = results[r.id];
              const amazonHref = safeHttpsUrl(r.amazonUrl);
              const aq = runner.liveStages[r.id] ?? r.autoQueue;
              const isQuickReviewable = QUICK_REVIEW_STATUSES.has(r.status);
              const isExpanded = isQuickReviewable && expanded.has(r.id);

              return (
                <li key={r.id} id={`draft-${r.id}`} className="scroll-mt-4 rounded-xl border bg-background p-3">
                  <div className="flex flex-wrap items-start gap-3">
                    <input type="checkbox" className="mt-1 size-4" aria-label={`Zaznacz ${r.title || 'szkic bez tytułu'}`}
                      checked={selected.has(r.id)} onChange={() => toggle(r.id)} />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link href={`/lister?draft=${r.id}`} className="font-medium hover:underline">{r.title || 'Szkic bez tytułu'}</Link>
                        <DraftStatus status={r.status} />
                        {r.offerId && <Pill tone="ok">Oferta {r.offerId}</Pill>}
                        {r.delivery?.delivery_date && r.delivery.handling_time && (
                          <span title={r.delivery.read_at ? `Odczyt amazon.pl: ${new Date(r.delivery.read_at).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' })}` : undefined}><Pill tone="neutral">
                            Amazon: {deliveryDayLabel(r.delivery.delivery_date)} → wysyłka {handlingLabel(r.delivery.handling_time)}
                          </Pill></span>
                        )}
                        {r.delivery && !r.delivery.delivery_date && r.delivery.error && <span title={r.delivery.error}><Pill tone="warn">Brak terminu dostawy na amazon.pl</Pill></span>}
                        {aq && aq.state !== 'ready' && (
                          <Pill tone={aq.state === 'error' ? 'bad' : 'warn'}>
                            {aq.state === 'running' && <Loader2 className="mr-1 size-3 animate-spin" />}
                            {aq.step || (aq.state === 'queued' ? 'W kolejce' : aq.state === 'running' ? 'Przetwarzanie…' : 'Błąd automatu')}
                          </Pill>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {account.name} · {r.author} · {new Date(r.updatedAt).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' })}
                        {r.categoryName && <> · {r.categoryName}</>}
                        {amazonHref && <> · <a href={amazonHref} target="_blank" rel="noreferrer" className="underline">Amazon</a></>}
                      </p>
                      <div className="flex flex-wrap gap-2 text-xs">
                        <span>{r.price != null ? formatPLN(r.price) : 'Brak ceny'}</span>
                        {r.marginPct != null && (
                          <Pill tone={r.meetsThreshold ? 'ok' : 'bad'}>Marża {formatPct(r.marginPct)}{r.meetsThreshold === false && ` (próg ${r.requiredMarginPct}% i min. 10 zł zarobku)`}</Pill>
                        )}
                        <Pill tone={r.reviewed ? 'ok' : 'warn'}>{r.imageCount} zdj. · {r.reviewed ? 'przejrzane' : 'bez przeglądu'}</Pill>
                        {r.ean && <Pill tone="neutral">EAN {r.ean}</Pill>}
                      </div>
                      {aq?.error && <p role="alert" className="text-xs text-bad">{aq.error}</p>}
                      {r.missing.length > 0 && <p className="text-xs text-warn">Brakuje: {r.missing.join(', ')}</p>}
                      {r.eanConflict && !res?.error && !r.lastError && <p role="alert" className="text-xs text-bad">{r.eanConflict}</p>}
                      {(res?.error || r.lastError) && <p role="alert" className="text-xs text-bad">{res?.error ?? r.lastError}</p>}
                      {r.catalogMatch && <p className={`text-xs ${r.catalogMatch.kind === 'photos' ? 'text-warn' : 'text-muted-foreground'}`}>Katalog Allegro: {r.catalogMatch.text}</p>}
                      {!res?.error && DRAFT_STATUS[r.status]?.hint && <p className="text-xs text-muted-foreground">Następny krok: {DRAFT_STATUS[r.status].hint}</p>}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {isQuickReviewable && (
                        <Button
                          size="sm"
                          variant={isExpanded ? 'secondary' : 'outline'}
                          onClick={() => toggleExpand(r.id)}
                          aria-expanded={isExpanded}
                        >
                          {r.eanConflict ? 'Popraw EAN' : 'Szybka weryfikacja'}
                          {isExpanded ? <ChevronUp className="ml-1 size-3.5" /> : <ChevronDown className="ml-1 size-3.5" />}
                        </Button>
                      )}
                      {amazonHref && canRetryAuto(r) && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void runner.retryDraft(r.id, amazonHref)}
                        >
                          <RotateCcw className="mr-1 size-3.5" /> Ponów automat
                        </Button>
                      )}
                      {r.status === 'PENDING_APPROVAL' && (
                        <>
                          <Button size="sm" disabled={!ready(r)} onClick={() => setApproving([r])}>Akceptuj</Button>
                          <Button size="sm" variant="outline" onClick={() => setReturning([r])}>Do poprawy</Button>
                        </>
                      )}
                      {['APPROVED', 'CREATING', 'UNCERTAIN', 'CREATED_INACTIVE', 'PENDING_PUBLISH'].includes(r.status) && (
                        <Button size="sm" variant="outline" disabled={pending} onClick={() => start(async () => {
                          const x = await checkAllegroState(r.id);
                          setResults((p) => ({ ...p, [r.id]: x }));
                          if (x.ok) toast.success(x.status === 'ACTIVE' ? `Oferta ${x.offerId} jest wystawiona` : 'Allegro wciąż wystawia ofertę — sprawdź za chwilę');
                          router.refresh();
                        })}>{['APPROVED', 'CREATED_INACTIVE'].includes(r.status) ? 'Wystaw w Allegro' : 'Sprawdź stan w Allegro'}</Button>
                      )}
                      {['DRAFT', 'NEEDS_FIX', 'ERROR'].includes(r.status) && (
                        <Link href={`/lister?draft=${r.id}`} className={buttonVariants({ size: 'sm', variant: 'outline' })}>Otwórz</Link>
                      )}
                      {r.canDelete && <Button size="sm" variant="ghost" className="text-bad" onClick={() => setDeleting([r])}>Usuń</Button>}
                    </div>
                  </div>

                  {isExpanded && (
                    <QuickReviewCard
                      // Gdy automat lub inna karta uzupełni szkic, formularz wczytuje się od nowa z aktualnych danych.
                      key={`${r.hasContent}:${!!r.content}:${r.category?.id}:${r.category?.confirmed}:${r.autoQueue?.state}`}
                      ai={{ aiEnabled, aiProvider, chatgpt }}
                      draft={{
                        id: r.id,
                        status: r.status,
                        title: r.title,
                        price: r.price,
                        purchaseGross: r.purchaseGross,
                        marginPct: r.marginPct,
                        meetsThreshold: r.meetsThreshold,
                        requiredMarginPct: r.requiredMarginPct,
                        imageCount: r.imageCount,
                        reviewed: r.reviewed,
                        missing: r.missing,
                        updatedAt: r.updatedAt,
                        ean: r.ean,
                        accountId: account.id,
                        category: r.category,
                        hasContent: r.hasContent,
                        content: r.content,
                        facts: r.facts,
                        lastError: r.lastError,
                        parameters: r.parameters,
                        amazonGallery: r.amazonGallery,
                      }}
                      onApprove={(fresh) => {
                        setApproving([{ ...r, updatedAt: fresh.updatedAt, price: fresh.price, reviewed: true }]);
                      }}
                      onChanged={() => router.refresh()}
                      onFixed={() => {
                        // Poprawiony szkic przechodzi z „W Allegro” lub „W edycji” do decyzji; pokazujemy go tam od razu.
                        setResults((p) => Object.fromEntries(Object.entries(p).filter(([id]) => id !== r.id)));
                        if (tab !== 'all') setTab('decide');
                      }}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <ConfirmDialog open={!!approving} onOpenChange={(o) => !o && setApproving(null)}
        title={approving && approving.length > 1 ? `Akceptacja szkiców (${approving.length})` : 'Akceptacja szkicu'}
        description={`Po akceptacji oferty zostaną utworzone w Allegro na koncie ${account.name} i od razu wystawione (aktywne).`}
        confirmLabel={`Akceptuj i utwórz na koncie ${account.name}`}
        onConfirm={async () => {
          const list = approving ?? [];
          const out = await approveDrafts(list.map((r) => ({ id: r.id, updatedAt: r.updatedAt, price: r.price! })));
          setResults((p) => ({ ...p, ...Object.fromEntries(out.map((x) => [x.id, x])) }));
          // Szkice ponad limit jednej partii zostają zaznaczone na następną.
          setSelected((s) => new Set([...s].filter((id) => !list.some((r) => r.id === id))));
          const ok = out.filter((x) => x.ok).length;
          if (ok) toast.success(`Zaakceptowano ${ok} z ${out.length}`);
          // Po wystawieniu jednego szkicu z szybkiej weryfikacji od razu otwieramy następny gotowy do sprawdzenia.
          if (list.length === 1 && out[0]?.ok) {
            const idx = visible.findIndex((x) => x.id === list[0].id);
            const next = [...visible.slice(idx + 1), ...visible.slice(0, Math.max(idx, 0))]
              .find((x) => x.id !== list[0].id && QUICK_REVIEW_STATUSES.has(x.status) && !results[x.id]?.ok);
            setExpanded(next ? new Set([next.id]) : new Set());
            if (next) setTimeout(() => document.getElementById(`draft-${next.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150);
          }
          if (ok < out.length) toast.error(`${out.length - ok} szkiców wymaga uwagi — szczegóły przy pozycjach`);
          router.refresh();
          return null;
        }}>
        <p>Konto docelowe: <b>{account.name}</b> · liczba ofert: <b>{approving?.length}</b></p>
        <ul className="max-h-64 space-y-1 overflow-y-auto">
          {approving?.map((r) => (
            <li key={r.id} className="rounded border p-2">
              <p className="font-medium">{r.title}</p>
              <p className="text-xs text-muted-foreground">{r.categoryName} · {r.price != null && formatPLN(r.price)} · marża {formatPct(r.marginPct)} · {r.imageCount} zdj. (przejrzane)</p>
              {r.meetsThreshold === false && <p className="text-xs text-bad">Marża poniżej progu {r.requiredMarginPct}% lub zarobek na czysto poniżej 10 zł</p>}
            </li>
          ))}
        </ul>
      </ConfirmDialog>

      <ConfirmDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)} title={many(deleting) ? `Usunąć szkice (${deleting!.length})?` : 'Usunąć szkic?'}
        description={`Konto ${account.name}. ${many(deleting) ? 'Szkice i ich zdjęcia' : 'Szkic i jego zdjęcia'} zostaną usunięte na stałe, bez możliwości przywrócenia.${deleting?.some((r) => r.offerId) ? ' Szkic z numerem oferty usuniemy tylko wtedy, gdy Allegro potwierdzi, że tej oferty już nie ma. Ofert w Allegro nie usuwamy.' : ''}`}
        confirmLabel={many(deleting) ? `Usuń szkice (${deleting!.length})` : 'Usuń szkic'} destructive
        onConfirm={async () => finish(await deleteDrafts(deleting!.map((r) => r.id)), 'Usunięto szkice')}>
        <DraftNames rows={deleting} />
      </ConfirmDialog>

      <ConfirmDialog open={!!returning} onOpenChange={(o) => !o && setReturning(null)} title={many(returning) ? `Zwróć do poprawy: ${returning!.length}` : 'Zwróć szkic do poprawy'}
        description={many(returning) ? 'Wybrany powód zostanie zapisany przy każdym z tych szkiców.' : undefined} confirmLabel="Zwróć do poprawy" destructive
        onConfirm={async () => finish(await returnForFix(returning!.map((r) => r.id), reason), 'Zwrócono do poprawy')}>
        <DraftNames rows={returning} />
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
