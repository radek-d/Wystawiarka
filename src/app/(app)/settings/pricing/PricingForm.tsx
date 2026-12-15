'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ConfirmDialog } from '@/components/common';
import { formatPLN } from '@/lib/pricingCalculator';
import { parseDecimal, PricingInput, type PricingValues } from '@/lib/pricingSchema';
import { saveGoal, savePricing } from './actions';

const text = (n: number) => String(n).replace('.', ',');
const describe = (v: PricingValues) => [
  ...v.thresholds.map((t) => `od ${formatPLN(t.fromGross)}: ${text(t.minMarginPct)}%`),
  `minimalny zarobek: ${formatPLN(v.minProfitNet)}`, `koszt kuriera: ${formatPLN(v.deliveryFeeGross)}`,
];

export function PricingForm({ saved, updatedAt, canEdit }: { saved: PricingValues; updatedAt: string; canEdit: boolean }) {
  const router = useRouter();
  const [rows, setRows] = useState(saved.thresholds.map((t) => ({ from: text(t.fromGross), pct: text(t.minMarginPct) })));
  const [profit, setProfit] = useState(text(saved.minProfitNet));
  const [fee, setFee] = useState(text(saved.deliveryFeeGross));
  const [next, setNext] = useState<PricingValues | null>(null);
  const [error, setError] = useState<string | null>(null);
  const setRow = (i: number, patch: Partial<{ from: string; pct: string }>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <form className="space-y-5" onSubmit={(e) => {
      e.preventDefault();
      const parsed = PricingInput.safeParse({
        thresholds: rows.map((r) => ({ fromGross: parseDecimal(r.from), minMarginPct: parseDecimal(r.pct) })),
        minProfitNet: parseDecimal(profit), deliveryFeeGross: parseDecimal(fee),
      });
      const issue = parsed.success ? null : parsed.error.issues[0];
      setError(issue ? (issue.code === 'custom' ? issue.message : 'Sprawdź pola: kwoty od zera w górę, marża od 0 do 90%.') : null);
      if (parsed.success) setNext(parsed.data);
    }}>
      <fieldset disabled={!canEdit} className="space-y-3">
        <legend className="font-medium">Minimalna marża według ceny oferty</legend>
        {rows.map((r, i) => (
          <div key={i} className="flex items-end gap-3">
            <div><Label htmlFor={`from-${i}`}>Cena od (zł)</Label>
              <Input id={`from-${i}`} inputMode="decimal" className="w-32" value={r.from} disabled={i === 0 || !canEdit} onChange={(e) => setRow(i, { from: e.target.value })} /></div>
            <div><Label htmlFor={`pct-${i}`}>Marża min. (%)</Label>
              <Input id={`pct-${i}`} inputMode="decimal" className="w-32" value={r.pct} onChange={(e) => setRow(i, { pct: e.target.value })} /></div>
            {canEdit && i > 0 && <Button type="button" size="icon" variant="ghost" aria-label={`Usuń przedział ${i + 1}`} onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 className="size-4" /></Button>}
          </div>
        ))}
        {canEdit && rows.length < 10 && <Button type="button" size="sm" variant="outline" onClick={() => setRows([...rows, { from: '', pct: '' }])}><Plus className="size-4" /> Dodaj przedział</Button>}
        <div className="grid max-w-md grid-cols-2 gap-3 pt-2">
          <div><Label htmlFor="profit">Minimalny zarobek na czysto (zł)</Label><Input id="profit" inputMode="decimal" value={profit} onChange={(e) => setProfit(e.target.value)} /></div>
          <div><Label htmlFor="fee">Koszt kuriera po Twojej stronie (zł)</Label><Input id="fee" inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} /></div>
        </div>
      </fieldset>
      {error && <p role="alert" className="text-sm text-bad">{error}</p>}
      {canEdit ? <Button type="submit">Zapisz ustawienia cen</Button> : <p className="text-sm text-muted-foreground">Ustawienia zmienia szefostwo lub administrator.</p>}
      <ConfirmDialog open={!!next} onOpenChange={(o) => { if (!o) setNext(null); }} title="Zmienić ustawienia cen?"
        description="Dotyczy obu kont Allegro: kreatora, alertów i sugerowanych cen. Ceny ofert w Allegro się nie zmienią."
        confirmLabel="Zmień ustawienia"
        onConfirm={async () => {
          const err = next && await savePricing(next, updatedAt);
          if (err) return err;
          toast.success('Zapisano ustawienia cen');
          router.refresh();
          return null;
        }}>
        {next && (
          <div className="grid grid-cols-2 gap-4">
            <div><p className="font-medium">Teraz</p><ul>{describe(saved).map((x) => <li key={x}>{x}</li>)}</ul></div>
            <div><p className="font-medium">Po zmianie</p><ul>{describe(next).map((x) => <li key={x}>{x}</li>)}</ul></div>
          </div>
        )}
      </ConfirmDialog>
    </form>
  );
}

export function GoalForm({ accountId, accountName, goal, canEdit }: { accountId: string; accountName: string; goal: number | null; canEdit: boolean }) {
  const router = useRouter();
  const [value, setValue] = useState(goal != null ? String(goal) : '');
  const [busy, setBusy] = useState(false);
  return (
    <form className="flex flex-wrap items-end gap-3" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true);
      const err = await saveGoal(accountId, parseDecimal(value));
      setBusy(false);
      if (err) { toast.error(err); return; }
      toast.success(`Zapisano cel konta ${accountName}`);
      router.refresh();
    }}>
      <div><Label htmlFor="goal">Nowe oferty w tym miesiącu</Label>
        <Input id="goal" inputMode="numeric" className="w-40" value={value} disabled={!canEdit} placeholder="Nie ustawiono" onChange={(e) => setValue(e.target.value)} /></div>
      {canEdit && <Button type="submit" variant="outline" disabled={busy}>Zapisz cel</Button>}
    </form>
  );
}
