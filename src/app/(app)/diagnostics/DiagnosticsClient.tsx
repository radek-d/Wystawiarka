'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, Pill } from '@/components/common';
import { readOfferAmazonNow, readSourceNow } from '@/components/DeliveryRefresher';
import { api, ApiError } from '@/lib/clientApi';
import { isExtensionReady, isExtensionWorking } from '@/lib/extensionBridge';
import { resolveEvents } from './actions';

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : 'Nieoczekiwany błąd');

export function CheckButton({ label, body }: { label: string; body: Record<string, string> }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ name: string; ok: boolean; message: string }[] | null>(null);
  return (
    <div className="space-y-2">
      <Button size="sm" variant="outline" disabled={busy} onClick={async () => {
        setBusy(true);
        try {
          setResult((await api<{ checks: { name: string; ok: boolean; message: string }[] }>('/api/diagnostics/check', { json: body })).checks);
        } catch (e) {
          setResult([{ name: 'Sprawdzenie', ok: false, message: errorText(e) }]);
        } finally {
          setBusy(false);
        }
      }}>{busy ? 'Sprawdzam…' : label}</Button>
      {result && <ul role="status" className="space-y-1 text-sm">{result.map((r) => <li key={r.name} className={r.ok ? 'text-ok' : 'text-bad'}>{r.name}: {r.message}</li>)}</ul>}
    </div>
  );
}

export function RetrySync({ account }: { account: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button size="sm" variant="outline" disabled={busy} onClick={async () => {
      setBusy(true);
      try {
        const r = await api<{ events: number; offers: number; done: boolean; skipped?: boolean }>('/api/diagnostics/retry', { json: { account } });
        if (r.skipped) toast.info('Synchronizacja tego konta już trwa albo skończyła się przed chwilą.');
        else if (r.done) toast.success(`Synchronizacja zakończona. Zdarzenia: ${r.events}, odświeżone oferty: ${r.offers}.`);
        else toast.warning('Nie wszystko się zmieściło. Resztę dokończy następne uruchomienie.');
      } catch (e) {
        toast.error(errorText(e));
      } finally {
        setBusy(false);
        router.refresh();
      }
    }}>{busy ? 'Synchronizuję…' : 'Wznów synchronizację'}</Button>
  );
}

export function ExtensionStatus() {
  const [state, setState] = useState<'ok' | 'reload' | 'none' | null>(null);
  useEffect(() => {
    let gone = false;
    void isExtensionWorking().then((ok) => { if (!gone) setState(ok ? 'ok' : isExtensionReady() ? 'reload' : 'none'); });
    return () => { gone = true; };
  }, []);
  if (state === null) return <Pill>Sprawdzam wtyczkę…</Pill>;
  return <Pill tone={state === 'ok' ? 'ok' : 'warn'}>{state === 'ok' ? 'Wtyczka działa w tej przeglądarce' : state === 'reload' ? 'Wtyczka przeładowana, odśwież stronę' : 'Brak wtyczki w tej przeglądarce'}</Pill>;
}

export type FailedRead = { kind: 'offer' | 'source'; id: string; url: string; title: string; error: string; at: string | null };

/** Ponawia tylko nieudane odczyty; udane zostają bez zmian. */
export function RetryReads({ failed }: { failed: FailedRead[] }) {
  const router = useRouter();
  const [progress, setProgress] = useState<string | null>(null);
  if (!failed.length) return <p className="text-sm text-ok">Brak nieudanych odczytów.</p>;
  return (
    <div className="space-y-2">
      <ul className="space-y-1 text-sm">
        {failed.slice(0, 10).map((f) => (
          <li key={f.id}><a href={f.url} target="_blank" rel="noreferrer" className="font-medium hover:underline">{f.title}</a> <span className="text-bad">{f.error}</span></li>
        ))}
        {failed.length > 10 && <li className="text-muted-foreground">i {failed.length - 10} kolejnych</li>}
      </ul>
      <Button size="sm" variant="outline" disabled={!!progress} onClick={async () => {
        let ok = 0;
        for (const [i, f] of failed.entries()) {
          setProgress(`Odczyt ${i + 1} z ${failed.length}…`);
          const r = await (f.kind === 'offer' ? readOfferAmazonNow(f.id, f.url) : readSourceNow(f.id, f.url)).catch((e) => ({ ok: false, noExtension: false, message: errorText(e) }));
          if (r.noExtension) { setProgress(null); toast.warning(r.message); return; }
          if (r.ok) ok++;
        }
        setProgress(null);
        (ok === failed.length ? toast.success : toast.warning)(`Ponowione odczyty: ${failed.length}, udane: ${ok}.`);
        router.refresh();
      }}>{progress ?? `Ponów nieudane odczyty (${failed.length})`}</Button>
    </div>
  );
}

export function CopyReport({ text }: { text: string }) {
  return (
    <Button variant="outline" onClick={async () => {
      try {
        await navigator.clipboard.writeText(text);
        toast.success('Skopiowano raport bez kluczy i danych osób');
      } catch {
        toast.error('Przeglądarka zablokowała kopiowanie');
      }
    }}>Kopiuj raport</Button>
  );
}

export type Problem = { key: string; ids: number[]; title: string; open: boolean; content: ReactNode };

/** Lista problemów z zaznaczaniem: jedno potwierdzenie zamyka wszystkie zaznaczone. */
export function ProblemList({ problems }: { problems: Problem[] }) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [closing, setClosing] = useState<Problem[] | null>(null);
  const open = problems.filter((p) => p.open);
  // Liczą się tylko widoczne pozycje: zmiana filtra nie zamknie sprawy, której nie widać.
  const chosen = open.filter((p) => selected.has(p.key));
  if (!problems.length) return <p className="py-6 text-center text-sm text-muted-foreground">Brak problemów dla tych filtrów.</p>;
  return (
    <>
      {open.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 border-y py-3">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4" checked={chosen.length === open.length} ref={(el) => { if (el) el.indeterminate = chosen.length > 0 && chosen.length < open.length; }}
              onChange={(e) => setSelected(new Set(e.target.checked ? open.map((p) => p.key) : []))} />
            Zaznacz wszystkie otwarte ({open.length})
          </label>
          <Button size="sm" className="sm:ml-auto" disabled={!chosen.length} onClick={() => setClosing(chosen)}>Oznacz zaznaczone jako rozwiązane ({chosen.length})</Button>
        </div>
      )}
      <ul className="divide-y">
        {problems.map((p) => (
          <li key={p.key} className="flex flex-wrap items-start gap-3 py-3 text-sm">
            {p.open && <input type="checkbox" className="mt-1 size-4" aria-label={`Zaznacz problem: ${p.title}`} checked={selected.has(p.key)}
              onChange={() => setSelected((s) => { const n = new Set(s); if (!n.delete(p.key)) n.add(p.key); return n; })} />}
            <div className="min-w-0 flex-1 basis-60 space-y-1">{p.content}</div>
            {p.open && <Button size="sm" variant="outline" onClick={() => setClosing([p])}>Oznacz jako rozwiązany</Button>}
          </li>
        ))}
      </ul>
      <ConfirmDialog open={!!closing} onOpenChange={(o) => !o && setClosing(null)} title={closing && closing.length > 1 ? `Zamknąć zaznaczone problemy (${closing.length})?` : 'Zamknąć ten problem?'}
        description={closing?.length === 1 ? closing[0].title : undefined} confirmLabel={closing && closing.length > 1 ? 'Zamknij problemy' : 'Zamknij problem'}
        onConfirm={async () => {
          const err = await resolveEvents(closing!.flatMap((p) => p.ids));
          if (err) return err;
          toast.success(closing!.length > 1 ? `Zamknięte problemy: ${closing!.length}` : 'Zamknięto problem');
          setSelected(new Set());
          router.refresh();
          return null;
        }}>
        {closing && closing.length > 1 && <ul className="max-h-48 list-disc overflow-y-auto pl-5">{closing.map((p) => <li key={p.key}>{p.title}</li>)}</ul>}
        <p>To tylko oznaczenie w panelu, niczego nie naprawia. Jeśli błąd się powtórzy, pojawi się jako nowy.</p>
      </ConfirmDialog>
    </>
  );
}
