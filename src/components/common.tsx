'use client';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { DRAFT_STATUS, TONE_CLASS, type Tone } from '@/lib/status';

export function Pill({ tone = 'neutral', children, className }: { tone?: Tone; children: React.ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap', TONE_CLASS[tone], className)}>
      {children}
    </span>
  );
}

export function DraftStatus({ status }: { status: string }) {
  const s = DRAFT_STATUS[status] ?? { label: status, tone: 'neutral' as Tone };
  return <Pill tone={s.tone}>{s.label}</Pill>;
}

/** Brakujące dane przy polu — sekcja 4: „Przy każdym nieuzupełnionym polu pokaż, czego brakuje”. */
export function Missing({ children }: { children: React.ReactNode }) {
  return <p className="mt-1 text-xs text-warn">Brakuje: {children}</p>;
}

/**
 * Okno potwierdzenia ważnej zmiany: pokazuje konto, zakres i skutki przed zapisem.
 * onConfirm zwraca komunikat błędu (zostaje w oknie) albo null (zamyka okno).
 */
export function ConfirmDialog({
  open, onOpenChange, title, description, children, confirmLabel, onConfirm, destructive,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description?: string;
  children?: React.ReactNode;
  confirmLabel: string;
  onConfirm: () => Promise<string | null>;
  destructive?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!busy) { setError(null); onOpenChange(o); } }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <div className="space-y-3 text-sm">{children}</div>
        {error && <p role="alert" className="rounded-md border border-bad/30 bg-bad-soft p-2 text-sm text-bad">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Anuluj</Button>
          <Button variant={destructive ? 'destructive' : 'default'} disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              const err = await onConfirm().catch((e: Error) => e.message);
              setBusy(false);
              if (err) setError(err);
              else onOpenChange(false);
            }}>
            {busy ? 'Zapisywanie…' : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function NoAccess({ what }: { what: string }) {
  return (
    <div className="mx-auto max-w-md rounded-xl border bg-background p-6 text-center">
      <h1 className="font-semibold">Brak uprawnień</h1>
      <p className="mt-1 text-sm text-muted-foreground">{what} jest dostępne dla szefostwa i administratora.</p>
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed bg-background p-8 text-center">
      <p className="font-medium">{title}</p>
      {children && <div className="mt-1 text-sm text-muted-foreground">{children}</div>}
    </div>
  );
}
