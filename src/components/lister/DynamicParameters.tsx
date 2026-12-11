'use client';
// Formularz parametrów zbudowany z definicji kategorii Allegro (typy, słowniki, jednostki, wymagalność)
// z podpowiedziami (Claude API albo plan ChatGPT przez lokalnego pomocnika) potwierdzonymi fragmentem źródła.
// Po wczytaniu kategorii podpowiedź uruchamia się sama (raz na kategorię szkicu); wpisane wartości mają pierwszeństwo.
import { useEffect, useMemo, useRef, useState, type SetStateAction } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Missing, Pill } from '@/components/common';
import type { AllegroParameter } from '@/lib/allegroClient';
import { checkParam, enforceFixedParameters, extractEanFromParams, findEanParam, isRequired, isValidGtin, mirrorEanToModelFields, missingRequired, normalizeGtin, type ParamValue } from '@/lib/allegroParams';
import { api, ApiError } from '@/lib/clientApi';
import { helperGenerate, useHelperStatus } from '@/components/chatgptHelper';
import { factsToText, type ProductFacts } from '@/lib/offerContent';

export function DynamicParameters({ aiEnabled, accountId, draftId, categoryId, facts, value, onChange, editable }: {
  aiEnabled: boolean; accountId: string; draftId: string | null; categoryId: string; facts: ProductFacts;
  value: ParamValue[]; onChange: (v: SetStateAction<ParamValue[]>) => void; editable: boolean;
}) {
  const [defs, setDefs] = useState<AllegroParameter[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [rejected, setRejected] = useState<{ name: string; error: string }[]>([]);
  const [showOptional, setShowOptional] = useState(false);
  const { status: helper } = useHelperStatus();
  const localReady = helper.state === 'connected' && helper.planUsage;
  const canSuggest = aiEnabled || localReady;
  const autoDone = useRef<string | null>(null);
  // Bieżąca kategoria (null po odmontowaniu) — wynik dla poprzedniej kategorii odrzucamy.
  const currentCategory = useRef<string | null>(categoryId);
  useEffect(() => {
    currentCategory.current = categoryId;
    return () => { currentCategory.current = null; };
  }, [categoryId]);

  const fetchDefs = () =>
    api<{ parameters?: AllegroParameter[] }>(`/api/allegro/categories?account=${accountId}&id=${categoryId}&parameters=1`)
      .then((r) => {
        const loaded = r.parameters ?? [];
        setDefs(loaded);
        if (editable && loaded.length > 0) {
          const enforced = enforceFixedParameters(loaded, value);
          const same = enforced.length === value.length && enforced.every((p, i) =>
            p.id === value[i]?.id
            && JSON.stringify(p.valuesIds ?? []) === JSON.stringify(value[i]?.valuesIds ?? [])
            && JSON.stringify(p.values ?? []) === JSON.stringify(value[i]?.values ?? []),
          );
          if (!same) onChange((cur) => enforceFixedParameters(loaded, cur));
        }
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Nie udało się pobrać parametrów kategorii'));
  const load = () => { setError(null); fetchDefs(); };
  useEffect(() => { fetchDefs(); }, [accountId, categoryId]); // eslint-disable-line react-hooks/exhaustive-deps

  const byId = useMemo(() => new Map(value.map((v) => [v.id, v])), [value]);
  const put = (v: ParamValue | null, id: string) => onChange((cur) => {
    const next = [...cur.filter((x) => x.id !== id), ...(v ? [v] : [])];
    const eanId = defs ? findEanParam(defs)?.id : undefined;
    const ean = normalizeGtin(v?.values?.[0] ?? '');
    return defs && id === eanId && isValidGtin(ean) ? mirrorEanToModelFields(next, defs, ean, extractEanFromParams(cur, defs)) : next;
  });

  const missing = defs ? missingRequired(defs, value) : [];
  const required = defs?.filter(isRequired) ?? [];
  const optional = defs?.filter((d) => !isRequired(d)) ?? [];

  async function suggest(auto = false) {
    if (!defs) return;
    const startCategory = categoryId;
    setBusy(true);
    try {
      const filled = value.filter((v) => v.valuesIds?.length || v.values?.some((x) => x.trim())).map((v) => v.id);
      type R = { suggestions: (ParamValue & { name: string })[]; rejected: { name: string; error: string }[] };
      const base = { account: accountId, categoryId, facts: factsToText(facts), filledIds: filled, draftId };
      let r: R;
      if (!aiEnabled && localReady) {
        // Pomocnik lokalny: serwer przygotowuje zapytanie, pomocnik woła ChatGPT, serwer waliduje wynik.
        const prep = await api<{ instructions: string; input: string; schema: unknown }>('/api/ai/suggest-parameters', { json: { ...base, mode: 'local_prepare' } });
        r = await api<R>('/api/ai/suggest-parameters', { json: { ...base, mode: 'local_result', local: await helperGenerate(prep) } });
      } else {
        r = await api<R>('/api/ai/suggest-parameters', { json: base });
      }
      if (currentCategory.current !== startCategory) return; // kategoria zmieniła się w trakcie analizy
      const add = r.suggestions.filter((s) => !filled.includes(s.id)).map(({ name: _n, ...s }) => s); // eslint-disable-line @typescript-eslint/no-unused-vars
      // Scalamy z najnowszym stanem: pola wypełnione przez pracownika w trakcie analizy (10–30 s) zostają.
      onChange((cur) => {
        const has = new Set(cur.filter((v) => v.valuesIds?.length || v.values?.some((x) => x.trim())).map((v) => v.id));
        const fresh = add.filter((a) => !has.has(a.id));
        return [...cur.filter((v) => !fresh.some((a) => a.id === v.id)), ...fresh];
      });
      setRejected(r.rejected);
      if (add.length || !auto) toast.success(`Uzupełniono ${add.length} parametrów — sprawdź je i zweryfikuj źródła`);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Podpowiedź parametrów nie powiodła się');
    } finally {
      setBusy(false);
    }
  }

  // Automatyczna podpowiedź raz na kategorię szkicu, gdy są dane produktu i dostępny silnik AI. Po ponownym otwarciu
  // szkicu nie uruchamia się, jeśli są już wartości od AI albo próba była zapisana w tej przeglądarce (limit planu ChatGPT).
  const hasFacts = factsToText(facts).length >= 20;
  useEffect(() => {
    if (!defs?.length || !editable || !canSuggest || !hasFacts || autoDone.current === categoryId) return;
    autoDone.current = categoryId;
    if (value.some((v) => v.origin === 'ai' && defs.some((d) => d.id === v.id))) return;
    const key = draftId ? `params-auto:${draftId}:${categoryId}` : null;
    try {
      if (key && localStorage.getItem(key)) return;
      if (key) localStorage.setItem(key, new Date().toISOString());
    } catch { /* brak localStorage — zostaje ograniczenie w pamięci */ }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- jednorazowe wywołanie zewnętrznego AI po wczytaniu kategorii
    suggest(true);
  }, [defs, editable, canSuggest, hasFacts, categoryId]); // eslint-disable-line react-hooks/exhaustive-deps

  const field = (d: AllegroParameter) => {
    const v = byId.get(d.id);
    const id = `p-${d.id}`;
    const err = errors[d.id];
    const validate = (input: { valueId?: string | null; value?: string | null }) => {
      if (!input.valueId && !input.value) { put(null, d.id); setErrors((e) => ({ ...e, [d.id]: '' })); return; }
      const r = checkParam(d, input);
      if (r.ok) { put({ ...r.value, origin: 'user' }, d.id); setErrors((e) => ({ ...e, [d.id]: '' })); }
      else setErrors((e) => ({ ...e, [d.id]: r.error }));
    };
    return (
      <div key={d.id}>
        <Label htmlFor={id} className="flex items-center gap-1.5">
          {d.name}{d.unit && <span className="text-muted-foreground">({d.unit})</span>}{isRequired(d) && <span className="text-bad" aria-label="wymagane">*</span>}
          {v?.origin === 'ai' && <Pill tone="info" className="ml-1">AI</Pill>}
        </Label>
        {d.type === 'dictionary' ? (
          <select id={id} disabled={!editable} value={v?.valuesIds?.[0] ?? ''} aria-invalid={!!err}
            className="mt-1 h-8 w-full rounded-lg border border-input bg-background px-2 text-sm"
            onChange={(e) => validate({ valueId: e.target.value || null })}>
            <option value="">— wybierz —</option>
            {(d.dictionary ?? []).map((o) => <option key={o.id} value={o.id}>{o.value}</option>)}
          </select>
        ) : (
          <Input id={id} disabled={!editable} defaultValue={v?.values?.[0] ?? ''} key={v?.values?.[0] ?? ''} aria-invalid={!!err}
            inputMode={d.type === 'string' ? undefined : 'decimal'} onBlur={(e) => validate({ value: e.target.value })} className="mt-1" />
        )}
        {d.type === 'dictionary' && v?.values?.[0] && <p className="mt-1 text-xs text-muted-foreground">Własna wartość: {v.values[0]}</p>}
        {err && <p className="mt-1 text-xs text-bad">{err}</p>}
        {v?.origin === 'ai' && v.source && <p className="mt-0.5 text-xs text-muted-foreground">Źródło: „{v.source}”</p>}
      </div>
    );
  };

  return (
    <section className="space-y-3 rounded-xl border bg-background p-4" aria-labelledby="par-h">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="par-h" className="mr-auto font-medium">4. Parametry</h2>
        {canSuggest && <Button size="sm" variant="outline" onClick={() => suggest()} disabled={!editable || busy || !defs}>{busy ? 'Analiza…' : 'Podpowiedz parametry'}</Button>}
      </div>
      {error && <p role="alert" className="text-sm text-bad">{error} <Button size="xs" variant="link" onClick={load}>Ponów</Button></p>}
      {!defs && !error && <p className="text-sm text-muted-foreground">Wczytywanie wymagań kategorii…</p>}
      {defs && missing.length > 0 && <Missing>{missing.map((m) => m.name).join(', ')}</Missing>}
      {rejected.length > 0 && (
        <details className="text-xs text-muted-foreground"><summary>Odrzucone podpowiedzi ({rejected.length})</summary>
          <ul>{rejected.map((r, n) => <li key={n}>{r.name}: {r.error}</li>)}</ul></details>
      )}
      <div className="grid gap-3 sm:grid-cols-2">{required.map(field)}</div>
      {optional.length > 0 && (
        <>
          <Button size="sm" variant="ghost" onClick={() => setShowOptional((s) => !s)}>
            {showOptional ? 'Ukryj parametry opcjonalne' : `Pokaż parametry opcjonalne (${optional.length})`}
          </Button>
          {showOptional && <div className="grid gap-3 sm:grid-cols-2">{optional.map(field)}</div>}
        </>
      )}
    </section>
  );
}
