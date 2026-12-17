'use client';
// Treść oferty: generowanie z Claude, tryb ręczny przez Claude Chat (5 bloków writing), edycja pól i podgląd jak opiswzor.png.
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Missing } from '@/components/common';
import { api, ApiError } from '@/lib/clientApi';
import { helperGenerate, useHelperStatus } from '@/components/chatgptHelper';
import { hasForbiddenTitleWord, parseWritingBlocks, unverifiedNumbers, validateOfferContent, withoutForbiddenWords, type OfferContent, type ProductFacts } from '@/lib/offerContent';

const EMPTY: OfferContent = {
  title: '', benefits: Array.from({ length: 4 }, () => ({ heading: '', body: '' })), specification: [], faq: [],
};

export type ChatgptState = 'unconfigured' | 'disconnected' | 'ready';

export function SectionEditor({ aiEnabled, aiProvider, chatgpt, facts, draftId, content, onChange, editable, heading = '2. Tytuł i opis' }: {
  aiEnabled: boolean; aiProvider?: 'claude' | 'gemini' | null; chatgpt: ChatgptState; facts: ProductFacts; draftId: string | null; content: OfferContent | null; onChange: (c: OfferContent) => void; editable: boolean; heading?: string;
}) {
  const [busy, setBusy] = useState<null | 'generate' | 'chatgpt'>(null);
  const { status: helper } = useHelperStatus();
  // Generowanie z planu: przez Wystawiarkę (zatwierdzona aplikacja OpenAI) albo przez lokalnego pomocnika.
  const localReady = chatgpt !== 'ready' && helper.state === 'connected' && helper.planUsage;
  const planReady = chatgpt === 'ready' || localReady;
  const [aiError, setAiError] = useState<string | null>(null);
  const [paste, setPaste] = useState<string | null>(null);
  const [pasted, setPasted] = useState<OfferContent | null>(null);
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [tab, setTab] = useState<'edit' | 'preview'>('edit');
  const c = content ?? EMPTY;
  const issues = content ? validateOfferContent(content, { brand: facts.brand }) : [];
  const issuesFor = (f: string) => issues.filter((i) => i.field === f || i.field.startsWith(`${f}.`));
  const guesses = content ? unverifiedNumbers(content, facts) : [];

  async function generate(mode: 'generate' | 'chatgpt', force = false) {
    setBusy(mode);
    setAiError(null);
    try {
      type R = { status: string; content?: OfferContent; missing?: string; cached?: boolean };
      let r: R;
      if (mode === 'chatgpt' && localReady) {
        // Pomocnik lokalny: serwer przygotowuje zapytanie, pomocnik woła ChatGPT, serwer waliduje wynik.
        const p = await api<R & { instructions?: string; input?: string; schema?: unknown }>('/api/ai/generate-offer', { json: { mode: 'local_prepare', facts, force } });
        r = p.status === 'prepared'
          ? await api<R>('/api/ai/generate-offer', { json: { mode: 'local_result', facts, draftId, local: await helperGenerate({ instructions: p.instructions!, input: p.input!, schema: p.schema }) } })
          : p;
      } else {
        r = await api<R>('/api/ai/generate-offer', { json: { mode, facts, draftId, force } });
      }
      if (r.status === 'insufficient_data') setAiError(`Za mało danych: ${r.missing}`);
      else if (r.content) {
        onChange(r.content);
        toast.success(r.cached ? 'Wstawiono zapisany wcześniej wynik dla tych samych danych' : `Wygenerowano treść${mode === 'chatgpt' ? ' z planu ChatGPT' : ''} — sprawdź ją przed zapisem`);
      }
    } catch (e) {
      setAiError(e instanceof ApiError ? e.message : 'Nie udało się wygenerować treści');
    } finally {
      setBusy(null);
    }
  }

  async function copyPrompt() {
    try {
      const r = await api<{ prompt: string }>('/api/ai/generate-offer', { json: { mode: 'prompt', facts } });
      await navigator.clipboard.writeText(r.prompt);
      toast.success('Skopiowano prompt. Wklej go w Claude Chat, a wynik wklej tutaj.');
      setPaste('');
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Nie udało się skopiować promptu');
    }
  }

  const set = (patch: Partial<OfferContent>) => onChange({ ...c, ...patch });

  return (
    <section className="space-y-3 rounded-xl border bg-background p-4" aria-labelledby="content-h">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="content-h" className="mr-auto font-medium">{heading}</h2>
        {/* Trybem głównym jest Claude Chat na koncie użytkownika; generowanie przez API tylko gdy skonfigurowano klucz. */}
        <Button size="sm" variant={aiEnabled || planReady ? 'outline' : 'default'} onClick={copyPrompt} disabled={!editable}>Kopiuj prompt do Claude Chat</Button>
        <Button size="sm" variant="outline" onClick={() => setPaste(paste === null ? '' : null)} disabled={!editable}>Wklej wynik z czatu</Button>
        {planReady && <Button size="sm" onClick={() => generate('chatgpt', !!content)} disabled={!editable || !!busy}>{busy === 'chatgpt' ? 'Generowanie…' : content ? 'Generuj ponownie z ChatGPT' : 'Generuj z ChatGPT'}</Button>}
        {!planReady && helper.state !== 'checking' && <a href="/settings/ai" className="text-xs underline text-muted-foreground">
          {helper.state === 'origin_blocked' ? 'Pomocnik ChatGPT wymaga aktualizacji' : 'Połącz ChatGPT, aby generować opisy'}</a>}
        {aiEnabled && <Button size="sm" variant={planReady ? 'ghost' : 'default'} onClick={() => generate('generate', !!content)} disabled={!editable || !!busy}>
          {busy === 'generate' ? 'Generowanie…' : content
            ? `Generuj ponownie z ${aiProvider === 'gemini' ? 'Gemini' : 'Claude'}`
            : `Generuj z ${aiProvider === 'gemini' ? 'Gemini' : 'Claude'}`}
        </Button>}
      </div>
      {!content && paste === null && (
        <p className="text-xs text-muted-foreground">
          Skopiuj prompt, wklej go w Claude Chat na swoim koncie, a odpowiedź (5 bloków) wklej z powrotem przyciskiem „Wklej wynik z czatu”. Treść możesz też wpisać ręcznie poniżej.
        </p>
      )}
      {planReady && (
        <p className="text-xs text-muted-foreground">
          Generuj z ChatGPT korzysta z limitu Twojego planu ChatGPT (Using ChatGPT plan){localReady ? ' przez pomocnika na tym komputerze' : ''}.{' '}
          <a href="https://chatgpt.com/settings/usage" target="_blank" rel="noreferrer" className="underline">Zarządzaj limitem</a>
        </p>
      )}
      {aiError && <p role="alert" className="rounded-md border border-warn/30 bg-warn-soft p-2 text-sm text-warn">{aiError} Treść w edytorze nie została zmieniona.</p>}

      {paste !== null && (
        <div className="space-y-2 rounded-lg border p-3">
          <Label htmlFor="paste">Odpowiedź z Claude Chat (5 bloków writing)</Label>
          <Textarea id="paste" rows={6} value={paste} onChange={(e) => { setPaste(e.target.value); setPasted(null); setPasteError(null); }} />
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => {
              const r = parseWritingBlocks(paste);
              if (r.ok) { setPasted(r.content); setPasteError(null); } else { setPasted(null); setPasteError(r.error); }
            }}>Sprawdź</Button>
            {pasted && <Button size="sm" onClick={() => { onChange(pasted); setPaste(null); setPasted(null); toast.success('Wstawiono treść z czatu'); }}>Wstaw do pól</Button>}
          </div>
          {pasteError && <p role="alert" className="text-sm text-bad">{pasteError}</p>}
          {pasted && (
            <div className="text-sm">
              <p className="font-medium">{pasted.title}</p>
              <p className="text-muted-foreground">{pasted.benefits.length} sekcje korzyści, {pasted.specification.length} parametrów, {pasted.faq.length} pytań FAQ</p>
              {validateOfferContent(pasted, { brand: facts.brand }).map((i, n) => <p key={n} className="text-warn">• {i.message}</p>)}
            </div>
          )}
        </div>
      )}

      <div role="tablist" className="flex gap-1 border-b">
        {(['edit', 'preview'] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
            className={`-mb-px border-b-2 px-3 py-1.5 text-sm ${tab === t ? 'border-primary font-medium' : 'border-transparent text-muted-foreground'}`}>
            {t === 'edit' ? 'Edycja' : 'Podgląd opisu'}
          </button>
        ))}
      </div>

      {tab === 'edit' ? (
        <div className="space-y-3">
          <div>
            <div className="flex items-baseline justify-between">
              <Label htmlFor="c-title">Tytuł oferty</Label>
              <span className={`text-xs ${[...c.title].length > 75 ? 'text-bad' : 'text-muted-foreground'}`}>{[...c.title].length}/75</span>
            </div>
            <Input id="c-title" value={c.title} disabled={!editable} onChange={(e) => set({ title: e.target.value.toLocaleUpperCase('pl') })} />
            {!c.title && <Missing>tytuł</Missing>}
            {issuesFor('title').map((i, n) => <p key={n} className="mt-1 text-xs text-bad">{i.message}</p>)}
            {editable && hasForbiddenTitleWord(c.title) && <Button size="xs" variant="outline" className="mt-1" onClick={() => set({ title: withoutForbiddenWords(c.title) })}>Popraw tytuł</Button>}
          </div>
          {c.benefits.map((b, n) => (
            <fieldset key={n} className="space-y-1 rounded-lg border p-2">
              <legend className="px-1 text-xs text-muted-foreground">Sekcja {n + 1}</legend>
              <Input aria-label={`Nagłówek sekcji ${n + 1}`} placeholder="🧲 NAGŁÓWEK Z JEDNYM EMOJI" value={b.heading} disabled={!editable}
                onChange={(e) => set({ benefits: c.benefits.map((x, i) => (i === n ? { ...x, heading: e.target.value } : x)) })} />
              <Textarea aria-label={`Treść sekcji ${n + 1}`} rows={3} value={b.body} disabled={!editable}
                onChange={(e) => set({ benefits: c.benefits.map((x, i) => (i === n ? { ...x, body: e.target.value } : x)) })} />
              {issuesFor(`benefits.${n}`).map((i, k) => <p key={k} className="text-xs text-bad">{i.message}</p>)}
            </fieldset>
          ))}
          <div>
            <Label htmlFor="c-spec">Specyfikacja („Nazwa: wartość”, jeden parametr w wierszu)</Label>
            <Textarea id="c-spec" rows={5} disabled={!editable} defaultValue={c.specification.map((s) => `${s.name}: ${s.value}`).join('\n')}
              key={c.specification.map((s) => s.name + s.value).join('|')}
              // Dzielimy na pierwszym „: ” (dwukropek ze spacją), by wartości typu 10:20 zostały nietknięte; bez spacji — pierwszy dwukropek.
              onBlur={(e) => set({ specification: e.target.value.split('\n').flatMap((l) => {
                const i = l.search(/:\s/);
                const k = i >= 0 ? i : l.indexOf(':');
                return k >= 0 ? [{ name: l.slice(0, k).trim(), value: l.slice(k + 1).trim() }] : [];
              }) })} />
            {issuesFor('specification').map((i, n) => <p key={n} className="mt-1 text-xs text-bad">{i.message}</p>)}
          </div>
          <div>
            <Label htmlFor="c-pkg">Zawartość opakowania (opcjonalnie, jedna pozycja w wierszu)</Label>
            <Textarea id="c-pkg" rows={2} disabled={!editable} value={(c.packageContents ?? []).join('\n')}
              onChange={(e) => set({ packageContents: e.target.value ? e.target.value.split('\n') : undefined })} />
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">FAQ (maks. 3)</legend>
            {c.faq.map((f, n) => (
              <div key={n} className="space-y-1 rounded-lg border p-2">
                <Input aria-label={`Pytanie ${n + 1}`} value={f.question} disabled={!editable}
                  onChange={(e) => set({ faq: c.faq.map((x, i) => (i === n ? { ...x, question: e.target.value } : x)) })} />
                <Textarea aria-label={`Odpowiedź ${n + 1}`} rows={2} value={f.answer} disabled={!editable}
                  onChange={(e) => set({ faq: c.faq.map((x, i) => (i === n ? { ...x, answer: e.target.value } : x)) })} />
                <Button size="xs" variant="ghost" disabled={!editable} onClick={() => set({ faq: c.faq.filter((_, i) => i !== n) })}>Usuń pytanie</Button>
              </div>
            ))}
            {c.faq.length < 3 && <Button size="sm" variant="outline" disabled={!editable} onClick={() => set({ faq: [...c.faq, { question: '', answer: '' }] })}>Dodaj pytanie</Button>}
          </fieldset>
          {issuesFor('content').map((i, n) => <p key={n} className="text-xs text-bad">{i.message}</p>)}
          {guesses.map((i, n) => <p key={`g${n}`} role="status" className="text-xs text-warn">{i.message}</p>)}
        </div>
      ) : (
        <DescriptionPreview content={c} />
      )}
    </section>
  );
}

/** Układ jak w opiswzor.png: tytuł, potem 4 wiersze — zdjęcie po lewej, treść po prawej. */
function DescriptionPreview({ content: c }: { content: OfferContent }) {
  const rows = [
    c.benefits.slice(0, 2).map((b) => <div key={b.heading}><h3 className="font-semibold">{b.heading}</h3><p>{b.body}</p></div>),
    c.benefits.slice(2, 4).map((b) => <div key={b.heading}><h3 className="font-semibold">{b.heading}</h3><p>{b.body}</p></div>),
    [<div key="spec"><h3 className="font-semibold">SPECYFIKACJA TECHNICZNA</h3><ul>{c.specification.map((s) => <li key={s.name}><b>{s.name}:</b> {s.value}</li>)}</ul>
      {c.packageContents?.length ? <><p className="mt-1 font-semibold">Zawartość opakowania:</p><ul>{c.packageContents.map((p) => <li key={p}>{p}</li>)}</ul></> : null}</div>],
    [<div key="faq"><h3 className="font-semibold">NAJCZĘŚCIEJ ZADAWANE PYTANIA</h3>{c.faq.map((f, n) => <div key={n}><p className="font-semibold">{n + 1}. {f.question}</p><p>{f.answer}</p></div>)}</div>],
  ];
  return (
    <div className="space-y-4 text-sm">
      <h2 className="text-lg font-bold">{c.title || 'Tytuł oferty'}</h2>
      {rows.map((r, n) => (
        <div key={n} className="grid gap-3 sm:grid-cols-[160px_1fr]">
          <div className="flex aspect-square items-center justify-center rounded border bg-muted text-xs text-muted-foreground">Zdjęcie {n + 1}</div>
          <div className="space-y-2">{r}</div>
        </div>
      ))}
    </div>
  );
}
