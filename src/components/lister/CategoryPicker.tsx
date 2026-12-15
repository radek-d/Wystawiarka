'use client';
// Kategoria: podpowiedź (Allegro + uzasadnienie Claude), wybór po numerze albo z drzewa. Pracownik zatwierdza wybór.
import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Missing, Pill } from '@/components/common';
import { api, ApiError } from '@/lib/clientApi';
import { factsToText, type ProductFacts } from '@/lib/offerContent';

export type PickedCategory = { id: string; name: string; path: string; confirmed: boolean };
type Suggestion = { id: string; name: string; path: string; reason: string | null };
type Node = { id: string; name: string; leaf: boolean };

export function CategoryPicker({ accountId, draftId, title, facts, value, onChange, editable, heading = '3. Kategoria Allegro' }: {
  accountId: string; draftId: string | null; title: string; facts: ProductFacts;
  value: PickedCategory | null; onChange: (v: PickedCategory | null) => void; editable: boolean; heading?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null);
  const [byId, setById] = useState('');
  const [tree, setTree] = useState<{ trail: Node[]; nodes: Node[] } | null>(null);

  const wrap = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await fn(); } catch (e) { setError(e instanceof ApiError ? e.message : 'Nie udało się pobrać kategorii z Allegro'); } finally { setBusy(false); }
  };

  const suggest = () => wrap(async () => {
    const r = await api<{ suggestions: Suggestion[]; ai: boolean }>('/api/ai/suggest-categories',
      { json: { account: accountId, title, details: factsToText(facts).slice(0, 3500), draftId } });
    setSuggestions(r.suggestions);
    // Decyzja 15.12.2026: kategoria wybrana przez AI (zweryfikowana w Allegro) jest od razu zatwierdzona; pracownik może ją zmienić.
    const top = r.ai ? r.suggestions[0] : undefined;
    if (top) onChange({ id: top.id, name: top.name, path: top.path, confirmed: true });
  });

  const pickId = (id: string) => wrap(async () => {
    const r = await api<{ category: { id: string; name: string; path: string; leaf: boolean } }>(`/api/allegro/categories?account=${accountId}&id=${encodeURIComponent(id)}`);
    if (!r.category.leaf) { setError(`„${r.category.path}” nie jest kategorią najniższego poziomu — wybierz podkategorię.`); return; }
    onChange({ id: r.category.id, name: r.category.name, path: r.category.path, confirmed: true });
  });

  const openTree = (node?: Node, trail: Node[] = []) => wrap(async () => {
    if (node?.leaf) { await pickId(node.id); setTree(null); return; }
    const r = await api<{ categories: Node[] }>(`/api/allegro/categories?account=${accountId}${node ? `&parent=${node.id}` : ''}`);
    setTree({ trail: node ? [...trail, node] : [], nodes: r.categories });
  });

  return (
    <section className="space-y-3 rounded-xl border bg-background p-4" aria-labelledby="cat-h">
      <h2 id="cat-h" className="font-medium">{heading}</h2>
      {value ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border p-2 text-sm">
          <div className="min-w-0 flex-1">
            <p className="font-medium">{value.name} <span className="text-muted-foreground">(ID {value.id})</span></p>
            <p className="text-xs text-muted-foreground">{value.path}</p>
          </div>
          {value.confirmed ? <Pill tone="ok">Zatwierdzona</Pill> : (
            <Button size="sm" disabled={!editable} onClick={() => onChange({ ...value, confirmed: true })}>Zatwierdź kategorię</Button>
          )}
          <Button size="sm" variant="ghost" disabled={!editable} onClick={() => onChange(null)}>Zmień</Button>
        </div>
      ) : <Missing>kategoria</Missing>}
      {value && !value.confirmed && <Missing>zatwierdzenie kategorii przez pracownika</Missing>}

      {editable && !value?.confirmed && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={suggest} disabled={busy || title.trim().length < 3}>{busy ? 'Szukanie…' : 'Podpowiedz kategorię'}</Button>
            <Button size="sm" variant="outline" onClick={() => openTree()} disabled={busy}>Przeglądaj drzewo</Button>
            <form className="flex gap-1" onSubmit={(e) => { e.preventDefault(); if (byId.trim()) pickId(byId.trim()); }}>
              <Label htmlFor="cat-id" className="sr-only">Numer kategorii</Label>
              <Input id="cat-id" className="h-7 w-32" placeholder="Numer kategorii" inputMode="numeric" value={byId} onChange={(e) => setById(e.target.value)} />
              <Button size="sm" variant="outline" type="submit" disabled={busy}>Wybierz</Button>
            </form>
          </div>
          {title.trim().length < 3 && <p className="text-xs text-muted-foreground">Podpowiedź wymaga nazwy produktu lub tytułu.</p>}
          {error && <p role="alert" className="text-sm text-bad">{error}</p>}

          {suggestions && (
            <ul className="space-y-1.5">
              {suggestions.map((s, n) => (
                <li key={s.id} className="flex items-start gap-2 rounded-lg border p-2 text-sm">
                  <span className="mt-0.5 text-xs text-muted-foreground">{n + 1}.</span>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{s.name} <span className="text-xs text-muted-foreground">ID {s.id}</span></p>
                    <p className="text-xs text-muted-foreground">{s.path}</p>
                    {s.reason && <p className="mt-0.5 text-xs">{s.reason}</p>}
                  </div>
                  <Button size="xs" variant="outline" onClick={() => onChange({ id: s.id, name: s.name, path: s.path, confirmed: true })}>Wybierz</Button>
                </li>
              ))}
            </ul>
          )}

          {tree && (
            <div className="rounded-lg border p-2 text-sm">
              <nav aria-label="Ścieżka kategorii" className="mb-1 flex flex-wrap items-center gap-1 text-xs">
                <button className="underline" onClick={() => openTree()}>Allegro</button>
                {tree.trail.map((t, i) => (
                  <span key={t.id} className="flex items-center gap-1"><ChevronRight className="size-3" />
                    <button className="underline" onClick={() => openTree(t, tree.trail.slice(0, i))}>{t.name}</button></span>
                ))}
              </nav>
              <ul className="max-h-64 overflow-y-auto">
                {tree.nodes.map((n) => (
                  <li key={n.id}>
                    <button className="flex w-full items-center justify-between rounded px-2 py-1 text-left hover:bg-muted" disabled={busy} onClick={() => openTree(n, tree.trail)}>
                      <span>{n.name}</span>{n.leaf ? <span className="text-xs text-muted-foreground">wybierz</span> : <ChevronRight className="size-3" />}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
