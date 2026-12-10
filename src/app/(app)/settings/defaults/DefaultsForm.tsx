'use client';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { ConfirmDialog, Missing } from '@/components/common';
import { loadSellerOptions, saveSellerDefaults, type DefaultKey, type OptionList } from './actions';

const FIELDS: { key: DefaultKey; label: string; preferred: string; required: boolean }[] = [
  { key: 'shipping_rates', label: 'Cennik dostawy', preferred: 'Dostawa Smart', required: true },
  { key: 'handling_time', label: 'Czas wysyłki', preferred: '24 godziny', required: true },
  { key: 'return_policy', label: 'Warunki zwrotu', preferred: 'Zwroty', required: true },
  { key: 'implied_warranty', label: 'Reklamacje (rękojmia)', preferred: '', required: true },
  { key: 'warranty', label: 'Gwarancja', preferred: '', required: false },
  { key: 'responsible_person', label: 'Osoba odpowiedzialna (GPSR)', preferred: 'SUCCESS COURIER SL', required: true },
  { key: 'responsible_producer', label: 'Producent odpowiedzialny (GPSR)', preferred: 'zhouyuanxing', required: true },
  { key: 'invoice', label: 'Opcje faktury', preferred: 'Faktura VAT', required: false },
  { key: 'tax_subject', label: 'Przedmiot oferty (VAT)', preferred: 'Towar', required: false },
  { key: 'tax_rate_cz', label: 'Stawka VAT Czechy', preferred: '21%', required: false },
  { key: 'wholesale_price_list', label: 'Cennik hurtowy (rabat B2B)', preferred: 'Rabat', required: false },
  { key: 'additional_services', label: 'Usługi dodatkowe', preferred: 'Zapakuj na prezent', required: false },
  { key: 'stock', label: 'Liczba sztuk', preferred: '100 szt.', required: false },
];

type Saved = { key: string; value_id: string; value_name: string };

export function DefaultsForm({ accountId, accountName, saved, canEdit }: { accountId: string; accountName: string; saved: Saved[]; canEdit: boolean }) {
  const [lists, setLists] = useState<OptionList[] | null>(null);
  const [values, setValues] = useState<Record<string, string>>(Object.fromEntries(saved.map((s) => [s.key, s.value_id])));
  const [confirm, setConfirm] = useState(false);

  const fetchLists = () =>
    loadSellerOptions(accountId).then((l) => {
      setLists(l);
      // Propozycja wartości uzgodnionych w specyfikacji, gdy nic nie zapisano.
      setValues((v) => {
        const next = { ...v };
        for (const f of FIELDS) {
          if (next[f.key] || !f.preferred) continue;
          const opts = l.find((x) => x.key === f.key)?.options ?? [];
          const want = f.preferred.toLowerCase();
          const hit = opts.find((o) => o.name.toLowerCase() === want) ?? opts.find((o) => o.name.toLowerCase().includes(want));
          if (hit) next[f.key] = hit.id;
        }
        return next;
      });
    });
  const load = () => { setLists(null); fetchLists(); };
  useEffect(() => { fetchLists(); }, [accountId]); // eslint-disable-line react-hooks/exhaustive-deps

  const nameOf = (key: string, id: string) => lists?.find((l) => l.key === key)?.options.find((o) => o.id === id)?.name ?? saved.find((s) => s.key === key)?.value_name ?? id;
  const changes = FIELDS.filter((f) => values[f.key] && values[f.key] !== saved.find((s) => s.key === f.key)?.value_id);

  return (
    <section className="space-y-3 rounded-xl border bg-background p-4" aria-busy={!lists}>
      <div className="flex items-center gap-2">
        <h2 className="mr-auto font-medium">Wartości domyślne nowych ofert</h2>
        <Button size="sm" variant="ghost" onClick={load} disabled={!lists}>Odśwież listy z Allegro</Button>
      </div>
      {!lists && <p className="text-sm text-muted-foreground">Wczytywanie list z Allegro…</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        {FIELDS.map((f) => {
          const list = lists?.find((l) => l.key === f.key);
          return (
            <div key={f.key}>
              <Label htmlFor={`d-${f.key}`}>{f.label}{f.required && <span className="text-bad"> *</span>}</Label>
              <select id={`d-${f.key}`} disabled={!canEdit || !list || !!list.error && !list.options.length}
                className="mt-1 h-8 w-full rounded-lg border border-input bg-background px-2 text-sm"
                value={values[f.key] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}>
                <option value="">— wybierz —</option>
                {list?.options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
              {list?.error && <p className="mt-1 text-xs text-bad">{list.error} <button className="underline" onClick={load}>Ponów</button></p>}
              {f.required && !values[f.key] && list && !list.error && <Missing>{f.label.toLowerCase()}</Missing>}
            </div>
          );
        })}
      </div>
      {canEdit ? (
        <Button disabled={!lists || changes.length === 0} onClick={() => setConfirm(true)}>Zapisz ustawienia — {accountName}</Button>
      ) : <p className="text-sm text-muted-foreground">Zmiany ustawień wykonuje szefostwo lub administrator.</p>}

      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title={`Zmiana ustawień konta ${accountName}`}
        description="Nowe wartości będą stosowane w kolejnych szkicach tego konta." confirmLabel="Zapisz"
        onConfirm={async () => {
          const r = await saveSellerDefaults(accountId, changes.map((f) => ({ key: f.key, id: values[f.key], name: nameOf(f.key, values[f.key]) })));
          if (!r.ok) return r.error ?? 'Błąd zapisu';
          toast.success('Zapisano ustawienia konta');
          return null;
        }}>
        <ul className="space-y-1">
          {changes.map((f) => {
            const old = saved.find((s) => s.key === f.key);
            return <li key={f.key}><b>{f.label}:</b> {old ? old.value_name : '—'} → {nameOf(f.key, values[f.key])}</li>;
          })}
        </ul>
      </ConfirmDialog>
    </section>
  );
}
