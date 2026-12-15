'use client';
// Agent: szuka produktów w podanych kategoriach amazon.pl, dopisuje pasujące do Mojej listy i przekazuje je kolejce szkiców.
// Kończy na szkicu. Wystawienie oferty zawsze zatwierdza człowiek w Szkicach.
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bot, Loader2, Square } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { DEFAULT_CRITERIA, MAX_PER_PHRASE, MAX_PHRASES, MAX_VARIANTS, searchCategory, type FoundProduct } from '@/lib/amazonAgent';
import { blockedReason } from '@/lib/blockedProducts';
import { agentRequest, isAgentReady, isExtensionReady } from '@/lib/extensionBridge';
import type { AutoQueueRunner } from '../drafts/AutoQueuePanel';
import { addProducts, knownAsins, saveRead } from './actions';

type Summary = { phrase: string; found: number; variants: number; rejected: Record<string, number> };
const FIELDS = [
  { key: 'want', label: 'Produktów z kategorii', min: 1, max: MAX_PER_PHRASE, step: 1 },
  { key: 'variants', label: 'Wariantów na produkt do', min: 0, max: MAX_VARIANTS, step: 1 },
  { key: 'minRating', label: 'Ocena od', min: 1, max: 5, step: 0.1 },
  { key: 'minReviews', label: 'Opinii od', min: 0, max: 100_000, step: 1 },
  { key: 'maxDays', label: 'Dostawa do (dni)', min: 0, max: 30, step: 1 },
] as const;
type Values = Record<(typeof FIELDS)[number]['key'], string>;

export function AgentPanel({ account, runner }: { account: { id: string; name: string }; runner: AutoQueueRunner }) {
  const router = useRouter();
  const [text, setText] = useState('');
  const [values, setValues] = useState<Values>({ want: '10', variants: String(MAX_VARIANTS), minRating: String(DEFAULT_CRITERIA.minRating), minReviews: String(DEFAULT_CRITERIA.minReviews), maxDays: String(DEFAULT_CRITERIA.maxDays) });
  const [running, setRunning] = useState(false);
  const [step, setStep] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [summary, setSummary] = useState<Summary[]>([]);
  const stopRef = useRef(false);
  // Po wyjściu z listy albo zmianie konta nie byłoby czym zatrzymać agenta, więc kończy sam.
  useEffect(() => { stopRef.current = false; return () => { stopRef.current = true; }; }, []);

  const phrases = [...new Set(text.split('\n').map((l) => l.trim()).filter(Boolean))];

  async function start(e: React.FormEvent) {
    e.preventDefault();
    setProblem(null);
    const blocked = phrases.filter((p) => blockedReason({ title: p }));
    if (blocked.length) {
      setProblem(`Nie wystawiamy LEGO, kosmetyków ani jedzenia. Usuń z listy: ${blocked.join(', ')}.`);
      return;
    }
    if (!isAgentReady()) {
      setProblem(isExtensionReady() ? 'Ta wersja wtyczki nie ma jeszcze agenta. Pobierz nową (Generowanie ofert → Instalacja).' : 'Nie widzę wtyczki w tej przeglądarce. Zainstaluj ją (Generowanie ofert → Instalacja) i odśwież stronę.');
      return;
    }
    stopRef.current = false;
    setRunning(true);
    setSummary([]);
    const seen = new Set<string>();
    const criteria = { minRating: Number(values.minRating), minReviews: Number(values.minReviews), maxDays: Number(values.maxDays) };
    let total = 0;
    let totalVariants = 0;
    try {
      for (const phrase of phrases) {
        if (stopRef.current) break;
        let found = 0;
        let variants = 0;
        const rejected: Record<string, number> = {};
        const show = () => setSummary((s) => [...s.filter((x) => x.phrase !== phrase), { phrase, found, variants, rejected: { ...rejected } }]);
        await searchCategory({
          phrase, criteria, seen, want: Number(values.want), maxVariants: Number(values.variants),
          read: (url) => agentRequest('read', url),
          known: (asins) => knownAsins({ accountId: account.id, asins }),
          stopped: () => stopRef.current,
          onStep: setStep,
          // Od razu na listę i do kolejki, żeby po zamknięciu karty nie przepadło to, co już znalezione.
          onFound: async (group) => {
            found++; total++;
            variants += group.length - 1; totalVariants += group.length - 1;
            show();
            await hand(group);
          },
          onReject: (why) => { rejected[why] = (rejected[why] ?? 0) + 1; show(); },
        });
        show();
      }
      toast.success(`Agent skończył. Znalezione produkty: ${total}, warianty: ${totalVariants}.`);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : 'Nieoczekiwany błąd agenta');
    } finally {
      await agentRequest('end').catch(() => {});
      setRunning(false);
      setStep('');
    }
  }

  /** Dopisuje znalezione do Mojej listy i zleca kolejce szkice. Bez AI produkty zostają na liście do późniejszego użycia. */
  async function hand(found: FoundProduct[]) {
    setStep('Zapisuję znaleziony produkt…');
    const urls = found.map((p) => p.url).join('\n');
    const saved = await addProducts(urls);
    if (!saved.ok) throw new Error(saved.error);
    const payloads = new Map(found.map((p) => [p.url, p.payload]));
    for (const row of saved.added) await saveRead(row.id, payloads.get(row.url));
    router.refresh();
    if (runner.aiReady) await runner.enqueueUrls(urls, payloads);
  }

  return (
    <form onSubmit={start} className="space-y-4 rounded-2xl border bg-card p-5 shadow-xs" aria-labelledby="agent-h">
      <div>
        <h2 id="agent-h" className="flex items-center gap-2 text-base font-semibold"><Bot className="size-4" />Agent: znajdź produkty</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Szuka na amazon.pl od najlepiej sprzedających się, w osobnym, zminimalizowanym oknie prywatnym bez konta Amazon. Pasujące produkty i ich warianty (kolor, rozmiar…) trafią na tę listę i powstaną z nich szkice na koncie {account.name}. Zdjęcia, cenę i EAN sprawdzisz w <Link href="/drafts" className="underline">Szkicach</Link>, nic nie wystawia się samo. Agent pomija LEGO, kosmetyki i jedzenie.
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="agent-phrases">Kategorie, jedna w wierszu (najwyżej {MAX_PHRASES})</Label>
        <Textarea id="agent-phrases" rows={3} value={text} maxLength={1000} disabled={running} onChange={(e) => setText(e.target.value)} placeholder={'lampki biurkowe\norganizery do szuflad'} />
      </div>
      <div className="grid grid-cols-2 items-end gap-3 sm:grid-cols-5">
        {FIELDS.map((f) => (
          <div key={f.key} className="space-y-1.5">
            <Label htmlFor={`agent-${f.key}`} className="text-xs">{f.label}</Label>
            <Input id={`agent-${f.key}`} type="number" required min={f.min} max={f.max} step={f.step} value={values[f.key]} disabled={running} onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))} />
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {running
          ? <Button type="button" variant="outline" onClick={() => { stopRef.current = true; setStep('Kończę po tej karcie…'); }}><Square className="mr-1.5 size-3.5" />Zatrzymaj agenta</Button>
          : <Button type="submit" disabled={!phrases.length || phrases.length > MAX_PHRASES}><Bot className="mr-1.5 size-4" />Szukaj i przygotuj szkice — {account.name}</Button>}
        {running && <span role="status" className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="size-3.5 shrink-0 animate-spin" />{step}</span>}
        {phrases.length > MAX_PHRASES && <span className="text-xs text-warn">Za dużo kategorii: {phrases.length}. Zostaw najwyżej {MAX_PHRASES}.</span>}
      </div>
      {running && <p className="text-xs text-muted-foreground">Zostań na tej stronie i nie zamykaj zminimalizowanego okna prywatnego. Między kartami agent robi kilka sekund przerwy.</p>}
      {!runner.aiReady && <p className="text-xs text-warn">Nie ma teraz AI do opisów, więc agent tylko dopisze produkty do listy. Szkice zrobisz później przyciskiem „Generuj oferty”.</p>}
      {problem && <p role="alert" className="text-sm text-bad">{problem}</p>}
      {summary.length > 0 && (
        <ul className="space-y-1 text-sm">
          {summary.map((s) => (
            <li key={s.phrase}>
              <b>{s.phrase}</b>: znaleziono {s.found}, warianty: {s.variants}
              {Object.keys(s.rejected).length > 0 && <span className="text-muted-foreground">, odrzucono {Object.values(s.rejected).reduce((a, b) => a + b, 0)} ({Object.entries(s.rejected).map(([why, n]) => `${why}: ${n}`).join(', ')})</span>}
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}
