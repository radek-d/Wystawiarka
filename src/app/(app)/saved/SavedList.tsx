'use client';
// Lista produktów użytkownika. Oferty z zaznaczonych pozycji przygotowuje ta sama kolejka co w Szkicach.
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Loader2, RefreshCw, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ConfirmDialog, DraftStatus, EmptyState, Pill } from '@/components/common';
import { parseBatchAmazonUrls, type AutoQueueMeta } from '@/lib/autoQueueHelpers';
import { importViaExtension, isExtensionReady, pingExtension } from '@/lib/extensionBridge';
import { formatPLN } from '@/lib/pricingCalculator';
import { QueuePills, QueueProgress, useAutoQueueRunner } from '../drafts/AutoQueuePanel';
import { AgentPanel } from './AgentPanel';
import { addProducts, removeProducts, saveNote, saveRead } from './actions';

export type SavedRow = {
  id: string; name: string; url: string; asin: string; note: string; purchaseGross: number | null; readAt: string | null;
  draft: { id: string; status: string; offerId: string | null; autoQueue: AutoQueueMeta | null; mine: boolean } | null;
};

/** Tyle ofert kolejka przyjmuje w jednym uruchomieniu (limit po stronie serwera w drafts/actions). */
const MAX_GENERATE = 30;
const when = (iso: string) => new Date(iso).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw', dateStyle: 'short', timeStyle: 'short' });
/** Produkt ze szkicem na tym koncie nie dostaje drugiego, chyba że jego oferty nie ma już w Allegro. */
const canGenerate = (r: SavedRow) => !r.draft || r.draft.status === 'DELETED_IN_ALLEGRO';
/** Szkic zatrzymany, przerwany albo z błędem. Przerwana kolejka wznawia się sama; ponowienie zostaje dla błędów i dla osób, które nie chcą czekać. */
function canRetry(r: SavedRow, live: AutoQueueMeta | undefined, active: boolean) {
  const aq = live ?? r.draft?.autoQueue;
  return !!aq && !active && (aq.state === 'error' || (aq.state !== 'ready' && !live));
}

export function SavedList({ rows, account, aiEnabled, aiProvider, chatgpt }: {
  rows: SavedRow[]; account: { id: string; name: string }; aiEnabled: boolean; aiProvider: 'claude' | 'gemini' | null; chatgpt: 'unconfigured' | 'disconnected' | 'ready';
}) {
  const router = useRouter();
  const stored = useMemo(() => rows.flatMap((r) => (r.draft ? [{ draftId: r.draft.id, url: r.url, meta: r.draft.autoQueue, mine: r.draft.mine }] : [])), [rows]);
  const runner = useAutoQueueRunner({ accountId: account.id, aiEnabled, aiProvider, chatgpt, stored });
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<'add' | 'generate' | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [removing, setRemoving] = useState<SavedRow[] | null>(null);
  const links = parseBatchAmazonUrls(text);
  const chosen = rows.filter((r) => selected.has(r.id));
  const toGenerate = chosen.filter(canGenerate);
  // Ponawianie i odczyt cen działają na zaznaczonych, a gdy nic nie zaznaczono, na całej liście.
  const scope = chosen.length ? chosen : rows;
  const scopeLabel = chosen.length ? 'zaznaczone' : 'wszystkie';
  const toRetry = scope.filter((r) => r.draft && !canGenerate(r) && canRetry(r, runner.liveStages[r.draft.id], runner.activeIds.includes(r.draft.id)));

  /** Nazwy i ceny czyta wtyczka, karta po karcie. Błąd jednej karty nie zatrzymuje pozostałych. */
  async function read(items: { id: string; url: string }[]) {
    if (!isExtensionReady() && !(await pingExtension(1500))) {
      toast.info('Nazwę i cenę odczyta wtyczka GaleriaAmazon. W tej przeglądarce jej nie widzę.');
      return;
    }
    const problems: string[] = [];
    for (const [i, it] of items.entries()) {
      setReading(`Odczyt z Amazona ${i + 1} z ${items.length}…`);
      const err = await importViaExtension(it.url).then((p) => saveRead(it.id, p)).catch((e) => (e instanceof Error ? e.message : 'Nie udało się odczytać karty'));
      if (err) problems.push(err);
      router.refresh();
    }
    setReading(null);
    if (problems.length) toast.warning(items.length === 1 ? problems[0] : `Bez pełnego odczytu: ${problems.length} z ${items.length}. ${problems[0]}`);
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy('add');
    const r = await addProducts(text).catch(() => ({ ok: false as const, error: 'Brak połączenia z serwerem' }));
    setBusy(null);
    if (!r.ok) { toast.error(r.error); return; }
    setText('');
    toast.success([`Dodano: ${r.added.length}`, r.existing && `już na liście: ${r.existing}`, r.invalid && `pominięte wiersze: ${r.invalid}`].filter(Boolean).join(', '));
    router.refresh();
    if (r.added.length) await read(r.added);
  }

  async function generate() {
    setBusy('generate');
    try {
      const r = await runner.enqueueUrls(toGenerate.map((x) => x.url).join('\n'));
      if (r.ok) setSelected(new Set());
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Nie udało się uruchomić generowania');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      <form onSubmit={add} className="space-y-3 rounded-2xl border bg-card p-5 shadow-xs">
        <div className="flex flex-wrap items-center gap-2"><Label htmlFor="links" className="text-base font-semibold">Dodaj produkty</Label><QueuePills accountName={account.name} runner={runner} /></div>
        <Textarea id="links" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder={'https://www.amazon.pl/dp/B0...\nhttps://www.amazon.pl/dp/B0...'} />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={busy === 'add' || !links.valid.length}>{busy === 'add' ? 'Dodaję…' : `Dodaj do listy${links.valid.length ? ` (${links.valid.length})` : ''}`}</Button>
          <span className="text-xs text-muted-foreground">Jeden link w wierszu, tylko amazon.pl.{links.invalid.length > 0 && <span className="text-warn"> Nierozpoznane wiersze: {links.invalid.length}.</span>}</span>
          {reading && <span role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" />{reading}</span>}
        </div>
      </form>

      <AgentPanel account={account} runner={runner} />

      {!rows.length ? <EmptyState title="Lista jest pusta">Wklej powyżej linki do produktów albo uruchom agenta.</EmptyState> : (
        <section className="rounded-2xl border bg-card shadow-xs" aria-label="Produkty na liście">
          <div className="space-y-2 border-b p-5">
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="size-4" checked={chosen.length === rows.length}
                  onChange={(e) => setSelected(new Set(e.target.checked ? rows.map((r) => r.id) : []))} />
                Zaznacz wszystkie ({rows.length})
              </label>
              <div className="flex flex-wrap gap-2 sm:ml-auto">
                {chosen.length > 0 && <Button variant="ghost" onClick={() => setRemoving(chosen)}>Usuń z listy ({chosen.length})</Button>}
                <Button variant="outline" disabled={!!reading || runner.running} title={runner.running ? 'Poczekaj, aż kolejka skończy pracę' : undefined} onClick={() => void read(scope)}>
                  <RefreshCw className="mr-1.5 size-4" />Odczytaj ceny: {scopeLabel} ({scope.length})
                </Button>
                <Button variant="outline" disabled={!toRetry.length || !runner.aiReady} title={toRetry.length ? undefined : 'Żaden szkic nie wymaga ponowienia'}
                  onClick={() => { for (const r of toRetry) void runner.retryDraft(r.draft!.id, r.url); setSelected(new Set()); }}>
                  <RotateCcw className="mr-1.5 size-4" />Ponów {scopeLabel} ({toRetry.length})
                </Button>
                <Button disabled={!!busy || !toGenerate.length || toGenerate.length > MAX_GENERATE} onClick={generate}>
                  {busy === 'generate' ? <Loader2 className="mr-1.5 size-4 animate-spin" /> : <Sparkles className="mr-1.5 size-4" />}Generuj oferty ({toGenerate.length}) — {account.name}
                </Button>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              Powstaną szkice ze zdjęciami, kategorią, opisem, parametrami i ceną. Warianty z podobną dostawą dostaną własne szkice. Przed wystawieniem sprawdzisz je w <Link href="/drafts" className="underline">Szkicach</Link>.
            </p>
            <p className="text-xs text-muted-foreground">
              „Generuj oferty” tworzy szkice dla zaznaczonych produktów, które go jeszcze nie mają. „Ponów” dokańcza szkice zatrzymane i z błędem, a gotowych nie rusza.
            </p>
            {reading && <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" />{reading}</p>}
            {toGenerate.length > MAX_GENERATE && <p className="text-xs text-warn">Naraz możesz wygenerować najwyżej {MAX_GENERATE} nowych ofert. Odznacz {toGenerate.length - MAX_GENERATE}.</p>}
            {!runner.aiReady && <p className="text-xs text-bad">Nie ma teraz czym pisać opisów. Uruchom pomocnika ChatGPT (zakładka Generowanie ofert) albo poproś administratora o włączenie AI.</p>}
            <QueueProgress runner={runner} />
          </div>
          <ul className="divide-y">
            {rows.map((r) => (
              <Row key={r.id} row={r} live={r.draft ? runner.liveStages[r.draft.id] : undefined} active={!!r.draft && runner.activeIds.includes(r.draft.id)} selected={selected.has(r.id)} reading={!!reading}
                onToggle={() => setSelected((s) => { const n = new Set(s); if (!n.delete(r.id)) n.add(r.id); return n; })}
                onRead={() => void read([r])} onRetry={() => void runner.retryDraft(r.draft!.id, r.url)} onRemove={() => setRemoving([r])} />
            ))}
          </ul>
        </section>
      )}

      <ConfirmDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} title={removing && removing.length > 1 ? `Usunąć z listy ${removing.length} produktów?` : 'Usunąć produkt z listy?'}
        description={removing?.length === 1 ? removing[0].name : undefined} confirmLabel="Usuń z listy" destructive
        onConfirm={async () => {
          const err = await removeProducts(removing!.map((r) => r.id));
          if (err) return err;
          setSelected(new Set());
          router.refresh();
          return null;
        }}>
        <p>Znikną z listy razem z notatkami. Utworzone szkice i oferty zostaną.</p>
      </ConfirmDialog>
    </div>
  );
}

function Row({ row: r, live, active, selected, reading, onToggle, onRead, onRetry, onRemove }: {
  row: SavedRow; live?: AutoQueueMeta; active: boolean; selected: boolean; reading: boolean; onToggle: () => void; onRead: () => void; onRetry: () => void; onRemove: () => void;
}) {
  const aq = live ?? r.draft?.autoQueue;
  return (
    <li className="flex flex-wrap items-start gap-3 p-5">
      <input type="checkbox" className="mt-1 size-4" aria-label={`Zaznacz ${r.name}`} checked={selected} onChange={onToggle} />
      <div className="min-w-0 flex-1 basis-60 space-y-1">
        <p className="font-medium break-words">{r.name}</p>
        <p className="text-xs text-muted-foreground">
          <a href={r.url} target="_blank" rel="noreferrer" className="underline">Amazon {r.asin}</a> · {r.purchaseGross != null ? `koszt ${formatPLN(r.purchaseGross)}` : 'koszt: brak odczytu'}{r.purchaseGross != null && r.readAt && ` (${when(r.readAt)})`}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {!r.draft ? <Pill>Bez szkicu</Pill> : aq && aq.state !== 'ready'
            ? <Pill tone={aq.state === 'error' ? 'bad' : 'warn'}>{active && <Loader2 className="mr-1 size-3 animate-spin" />}{aq.step || 'W kolejce'}</Pill>
            : <DraftStatus status={r.draft.status} />}
          {r.draft?.offerId && <Pill tone="ok">Oferta {r.draft.offerId}</Pill>}
        </div>
        {aq?.error && <p role="alert" className="text-xs text-bad">{aq.error}</p>}
        <Input aria-label={`Notatka: ${r.name}`} className="mt-2 h-8 max-w-md text-sm" maxLength={2000} placeholder="Notatka" defaultValue={r.note}
          onBlur={async (e) => {
            if (e.target.value === r.note) return;
            const err = await saveNote(r.id, e.target.value).catch(() => 'Nie udało się zapisać notatki');
            if (err) toast.error(err); else toast.success('Zapisano notatkę');
          }} />
      </div>
      <div className="flex flex-wrap gap-1.5">
        {canRetry(r, live, active) && <Button size="sm" variant="outline" onClick={onRetry}><RotateCcw className="mr-1 size-3.5" /> Ponów</Button>}
        {r.draft && <Link href={`/lister?draft=${r.draft.id}`} className={buttonVariants({ size: 'sm', variant: 'outline' })}>Otwórz szkic</Link>}
        <Button size="sm" variant="ghost" disabled={reading} title="Odczytaj nazwę i cenę z Amazona" aria-label={`Odczytaj nazwę i cenę: ${r.name}`} onClick={onRead}><RefreshCw className="size-4" /></Button>
        <Button size="sm" variant="ghost" title="Usuń z listy" aria-label={`Usuń z listy: ${r.name}`} onClick={onRemove}><Trash2 className="size-4" /></Button>
      </div>
    </li>
  );
}
