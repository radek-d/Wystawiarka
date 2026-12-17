import type { Metadata } from 'next';
import Link from 'next/link';
import { getWorkspace } from '@/lib/accounts';
import { activeServerAiProvider } from '@/lib/geminiClient';
import { groupEvents, moduleInfo, MODULES, nextSyncAt, sanitize, syncIsLate, type EventRow } from '@/lib/diagnostics';
import { DRAFT_STATUS } from '@/lib/status';
import { supabaseAdmin } from '@/lib/supabase';
import { AutoSubmit } from '@/components/AutoSubmit';
import { NoAccess, Pill } from '@/components/common';
import { Button } from '@/components/ui/button';
import { CheckButton, CopyReport, ExtensionStatus, ProblemList, RetryReads, RetrySync, type FailedRead } from './DiagnosticsClient';

export const metadata: Metadata = { title: 'Diagnostyka' };

const card = 'min-w-0 rounded-2xl border bg-card p-5 shadow-xs space-y-3';
const select = 'h-9 rounded-lg border border-input bg-background px-3 text-sm';
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw', dateStyle: 'short', timeStyle: 'short' }) : 'brak');
const CONN: Record<string, string> = { connected: 'Połączone', expired: 'Autoryzacja wygasła', error: 'Błąd', disconnected: 'Niepołączone' };
const OP_KIND: Record<string, string> = {
  create_offer: 'Utworzenie oferty', publish_offer: 'Publikacja', change_price: 'Zmiana ceny', delete_offer: 'Usunięcie oferty', end_offer: 'Zakończenie oferty',
  edit_offer: 'Edycja oferty', set_handling_time: 'Czas wysyłki',
};
const OP_STATUS: Record<string, { label: string; tone: 'ok' | 'warn' | 'bad' }> = {
  confirmed: { label: 'Potwierdzone', tone: 'ok' }, failed: { label: 'Nieudane', tone: 'bad' }, uncertain: { label: 'Wynik nieznany', tone: 'warn' },
  sent: { label: 'Wysłane', tone: 'warn' }, pending: { label: 'W kolejce', tone: 'warn' },
};
const AI_KIND: Record<string, string> = { generate_offer: 'Opisy', suggest_categories: 'Kategorie', suggest_parameters: 'Parametry' };
const one = <T,>(x: unknown) => ((Array.isArray(x) ? x[0] : x) ?? null) as T | null;

type Search = { account?: string; module?: string; state?: string; code?: string; from?: string };

export default async function DiagnosticsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const { session, accounts } = await getWorkspace();
  if (!session.fullAccess) return <NoAccess what="Panel diagnostyczny" />;
  const f = await searchParams;
  const ids = accounts.map((a) => a.id);
  const monthAgo = new Date(new Date().getTime() - 30 * 86_400_000).toISOString();
  // Odczyt kluczem serwera po sprawdzeniu pełnego dostępu (połączenia Allegro nie mają polityk dla klienta); bez tokenów i treści.
  const admin = supabaseAdmin();
  let events = admin.from('diagnostic_events').select('id, module, code, message, allegro_account_id, ref, first_seen_at, last_seen_at, occurrences, resolved_at').order('last_seen_at', { ascending: false }).limit(500);
  if (f.state !== 'all') events = f.state === 'resolved' ? events.not('resolved_at', 'is', null) : events.is('resolved_at', null);
  if (f.account && ids.includes(f.account)) events = events.eq('allegro_account_id', f.account);
  if (f.module && f.module in MODULES) events = events.eq('module', f.module);
  if (f.code) events = events.eq('code', f.code.slice(0, 60));
  if (f.from && /^\d{4}-\d{2}-\d{2}$/.test(f.from) && !Number.isNaN(Date.parse(f.from))) events = events.gte('last_seen_at', f.from);
  const [{ data: conns }, { data: sync }, { data: rows }, { data: ops }, { data: ai }, { data: reads }, { data: sources }] = await Promise.all([
    admin.from('allegro_connections').select('allegro_account_id, status, seller_login, last_error, access_expires_at, updated_at').in('allegro_account_id', ids),
    admin.from('allegro_sync_state').select('allegro_account_id, last_event_id, last_full_import_at, last_sync_at, last_error, import_offset').in('allegro_account_id', ids),
    events,
    admin.from('allegro_operations').select('id, kind, status, allegro_account_id, allegro_offer_id, draft_id, error, created_at').in('allegro_account_id', ids).order('created_at', { ascending: false }).limit(20),
    admin.from('ai_jobs').select('kind, model, error, input_tokens, output_tokens, draft_id, created_at').gte('created_at', monthAgo).order('created_at', { ascending: false }).limit(1000),
    admin.from('offer_amazon').select('offer_id, price_read_at, checked_at, error, offers(title, amazon_url, status)').in('allegro_account_id', ids).order('checked_at', { ascending: false, nullsFirst: false }).limit(1000),
    admin.from('amazon_sources').select('id, url_normalized, asin, role, price_read_at, checked_at, last_error').not('product_id', 'is', null).eq('role', 'backup').limit(500),
  ]);

  const name = (id: string | null) => accounts.find((a) => a.id === id)?.name ?? (id ? 'Inne konto' : 'Wspólne');
  const groups = groupEvents((rows ?? []) as EventRow[]);
  const draftIds = [...new Set(groups.flatMap((g) => g.draftIds))].slice(0, 200);
  const { data: drafts } = draftIds.length ? await admin.from('drafts').select('id, title, status, allegro_account_id').in('id', draftIds) : { data: [] };
  const draft = new Map((drafts ?? []).map((d) => [d.id, d]));

  const offerReads = (reads ?? []).map((r) => ({ ...r, offer: one<{ title: string | null; amazon_url: string | null; status: string | null }>(r.offers) })).filter((r) => r.offer?.amazon_url && r.offer.status !== 'DELETED');
  const failed: FailedRead[] = [
    ...offerReads.filter((r) => r.error).map((r) => ({ kind: 'offer' as const, id: r.offer_id, url: r.offer!.amazon_url!, title: r.offer!.title ?? 'Oferta', error: r.error!, at: r.checked_at })),
    ...(sources ?? []).filter((s) => s.last_error).map((s) => ({ kind: 'source' as const, id: s.id, url: s.url_normalized, title: `Źródło zapasowe ${s.asin}`, error: s.last_error!, at: s.checked_at })),
  ];
  const lastRead = [...offerReads, ...(sources ?? [])].map((r) => r.price_read_at).filter(Boolean).sort().at(-1);

  const provider = activeServerAiProvider();
  const aiOk = (ai ?? []).find((j) => !j.error);
  const aiErrors = (ai ?? []).filter((j) => j.error);
  const usage = new Map<string, { calls: number; input: number; output: number }>();
  for (const j of ai ?? []) {
    const key = `${AI_KIND[j.kind] ?? j.kind}|${j.model}`;
    const u = usage.get(key) ?? { calls: 0, input: 0, output: 0 };
    usage.set(key, { calls: u.calls + 1, input: u.input + (j.input_tokens ?? 0), output: u.output + (j.output_tokens ?? 0) });
  }
  const report = sanitize([
    `Raport Wystawiarki, ${when(new Date().toISOString())}`,
    ...accounts.map((a) => {
      const c = conns?.find((x) => x.allegro_account_id === a.id);
      const s = sync?.find((x) => x.allegro_account_id === a.id);
      return `Allegro ${a.name}: ${CONN[c?.status ?? ''] ?? 'Niepołączone'}, synchronizacja ${when(s?.last_sync_at)}, błąd: ${s?.last_error ?? c?.last_error ?? 'brak'}`;
    }),
    `Amazon: ostatni odczyt ceny ${when(lastRead)}, nieudane: ${failed.length}`,
    `AI: ${provider ?? 'brak klucza'}, ostatnie udane ${when(aiOk?.created_at)}, błędy w 30 dni: ${aiErrors.length}`,
    ...groups.map((g) => `[${g.module}/${g.code}] ${name(g.allegro_account_id)}, ${g.occurrences}x, ${when(g.first_seen_at)} – ${when(g.last_seen_at)}: ${g.message}; szkice: ${g.draftIds.join(', ') || 'brak'}; operacje: ${g.operationIds.join(', ') || 'brak'}`),
  ].join('\n'));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4">
        <div className="min-w-0 flex-1">
          <h1 className="text-4xl font-bold tracking-tight">Diagnostyka</h1>
          <p className="mt-1 text-muted-foreground">Stan usług, zadania w tle i błędy obu kont z następnym krokiem.</p>
        </div>
        <CopyReport text={report} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {accounts.map((a) => {
          const c = conns?.find((x) => x.allegro_account_id === a.id);
          const s = sync?.find((x) => x.allegro_account_id === a.id);
          const connected = c?.status === 'connected';
          const late = syncIsLate(s?.last_sync_at ?? null);
          return (
            <section key={a.id} className={card} aria-label={`Allegro ${a.name}`}>
              <h2 className="flex flex-wrap items-center gap-2 text-lg font-bold">Allegro — {a.name}
                <Pill tone={connected ? 'ok' : 'bad'}>{CONN[c?.status ?? ''] ?? 'Niepołączone'}</Pill>
                {connected && <Pill tone={s?.last_error ? 'bad' : late ? 'warn' : 'ok'}>{s?.last_error ? 'Błąd synchronizacji' : late ? 'Synchronizacja opóźniona' : 'Synchronizacja działa'}</Pill>}
              </h2>
              <ul className="space-y-1 text-sm text-muted-foreground">
                <li>Ostatnia udana synchronizacja: {when(s?.last_sync_at)}. Następna około {when(nextSyncAt())} (co 15 minut, z przesunięciem do 15 minut).</li>
                <li>Ostatni pełny import: {when(s?.last_full_import_at)}{s?.import_offset != null && `, w toku od pozycji ${s.import_offset}`}.</li>
                {(s?.last_error || c?.last_error) && <li className="text-bad">{s?.last_error ?? c?.last_error}</li>}
              </ul>
              <div className="flex flex-wrap items-start gap-2">
                <CheckButton label="Sprawdź połączenie" body={{ service: 'allegro', account: a.id }} />
                {connected ? <RetrySync account={a.id} /> : <Link className="text-sm underline" href="/settings/defaults">Połącz konto ponownie</Link>}
              </div>
            </section>
          );
        })}

        <section className={card} aria-label="Amazon i wtyczka">
          <h2 className="flex flex-wrap items-center gap-2 text-lg font-bold">Amazon i wtyczka <ExtensionStatus /></h2>
          <p className="text-sm text-muted-foreground">
            Oferty i źródła zapasowe z odczytem: {offerReads.length + (sources ?? []).filter((s) => s.checked_at).length}. Ostatnia odczytana cena: {when(lastRead)}. Ceny czyta wtyczka, gdy Wystawiarka jest otwarta w przeglądarce. Każda karta co około 2 godziny, a komputery z otwartą Wystawiarką dzielą się pracą.
          </p>
          <RetryReads failed={failed} />
        </section>

        <section className={card} aria-label="AI">
          <h2 className="flex flex-wrap items-center gap-2 text-lg font-bold">AI
            <Pill tone={provider ? 'ok' : 'warn'}>{provider === 'claude' ? 'Claude API' : provider === 'gemini' ? 'Gemini' : 'Brak klucza na serwerze'}</Pill>
          </h2>
          <p className="text-sm text-muted-foreground">Ostatnie udane zadanie: {aiOk ? `${AI_KIND[aiOk.kind] ?? aiOk.kind}, ${aiOk.model}, ${when(aiOk.created_at)}` : 'brak w ostatnich 30 dniach'}.</p>
          {usage.size > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground"><tr><th className="py-1 pr-3 font-medium">Zadanie (30 dni)</th><th className="py-1 pr-3 font-medium">Model</th><th className="py-1 pr-3 text-right font-medium">Wywołania</th><th className="py-1 text-right font-medium">Tokeny wej. / wyj.</th></tr></thead>
                <tbody>{[...usage].map(([k, u]) => <tr key={k} className="border-t"><td className="py-1 pr-3">{k.split('|')[0]}</td><td className="py-1 pr-3">{k.split('|')[1]}</td><td className="py-1 pr-3 text-right">{u.calls}</td><td className="py-1 text-right whitespace-nowrap">{u.input.toLocaleString('pl-PL')} / {u.output.toLocaleString('pl-PL')}</td></tr>)}</tbody>
              </table>
            </div>
          )}
          {aiErrors.slice(0, 3).map((j, i) => (
            <p key={i} className="text-sm text-bad">{when(j.created_at)} · {AI_KIND[j.kind] ?? j.kind}: {sanitize(j.error!).slice(0, 160)}{j.draft_id && <> · <Link className="underline" href={`/lister?draft=${j.draft_id}`}>Otwórz szkic</Link></>}</p>
          ))}
        </section>

        <section className={card} aria-label="Supabase">
          <h2 className="text-lg font-bold">Supabase</h2>
          <p className="text-sm text-muted-foreground">Logowanie, baza danych i pliki zdjęć. Aktualizacje na żywo (Realtime) nie są używane: dane odświeżają się po wejściu na stronę.</p>
          <CheckButton label="Sprawdź Supabase" body={{ service: 'supabase' }} />
        </section>
      </div>

      <section className={card} aria-labelledby="ev-h">
        <h2 id="ev-h" className="text-lg font-bold">Problemy</h2>
        <form className="flex flex-wrap items-end gap-2">
          <AutoSubmit name="state" label="Status" defaultValue={f.state ?? ''} className={select} options={[['', 'Otwarte'], ['resolved', 'Rozwiązane'], ['all', 'Wszystkie']]} />
          <AutoSubmit name="account" label="Konto" defaultValue={f.account ?? ''} className={select} options={[['', 'Oba konta'], ...accounts.map((a): [string, string] => [a.id, a.name])]} />
          <AutoSubmit name="module" label="Moduł" defaultValue={f.module ?? ''} className={select} options={[['', 'Wszystkie moduły'], ...Object.entries(MODULES).map(([k, m]): [string, string] => [k, m.label])]} />
          <input name="code" aria-label="Kod błędu" placeholder="Kod błędu" defaultValue={f.code ?? ''} className={`${select} w-36`} />
          <input name="from" type="date" aria-label="Od dnia" defaultValue={f.from ?? ''} className={select} />
          <Button type="submit" variant="outline">Filtruj</Button>
        </form>
        <ProblemList problems={groups.map((g) => {
          const account = name(g.allegro_account_id ?? draft.get(g.draftIds[0])?.allegro_account_id ?? null);
          return {
            key: g.key, ids: g.ids, open: !g.resolved_at, title: `${moduleInfo(g.module).label}, ${account}: ${sanitize(g.message).slice(0, 110)}`,
            content: (
              <>
                <p className="flex flex-wrap items-center gap-2"><Pill tone={g.resolved_at ? 'ok' : 'bad'}>{g.resolved_at ? 'Rozwiązany' : 'Otwarty'}</Pill><b>{moduleInfo(g.module).label}</b><span className="text-muted-foreground">{account} · kod {g.code} · {g.occurrences}×</span></p>
                <p>{sanitize(g.message)}</p>
                {!g.resolved_at && <p className="text-muted-foreground">Co dalej: {moduleInfo(g.module).nextStep}</p>}
                <p className="text-xs text-muted-foreground">Pierwszy raz {when(g.first_seen_at)}, ostatnio {when(g.last_seen_at)}</p>
                {g.draftIds.slice(0, 5).map((id) => {
                  const d = draft.get(id);
                  return <p key={id} className="text-xs">{d ? <><Link className="underline" href={`/lister?draft=${id}`}>{d.title || 'Szkic bez tytułu'}</Link> · teraz: {DRAFT_STATUS[d.status]?.label ?? d.status}</> : <span className="text-muted-foreground">Szkic został usunięty</span>}</p>;
                })}
                {g.draftIds.length > 5 && <p className="text-xs text-muted-foreground">i {g.draftIds.length - 5} kolejnych szkiców</p>}
              </>
            ),
          };
        })} />
      </section>

      <section className={card} aria-labelledby="op-h">
        <h2 id="op-h" className="text-lg font-bold">Ostatnie operacje w Allegro</h2>
        <ul className="divide-y text-sm">
          {(ops ?? []).map((o) => (
            <li key={o.id} className="flex flex-wrap items-center gap-2 py-2">
              <Pill tone={OP_STATUS[o.status]?.tone}>{OP_STATUS[o.status]?.label ?? o.status}</Pill>
              <span className="min-w-0 flex-1">{OP_KIND[o.kind] ?? o.kind} · {name(o.allegro_account_id)}{o.allegro_offer_id && ` · AL ${o.allegro_offer_id}`}
                <span className="block text-xs text-muted-foreground">{when(o.created_at)}{o.error && ` · ${sanitize(o.error).slice(0, 200)}`}</span></span>
              {o.kind === 'change_price' && o.status === 'uncertain' ? <Link className="underline" href="/alerts">Sprawdź w Alertach</Link>
                : o.draft_id && <Link className="underline" href={o.status === 'uncertain' ? '/drafts' : `/lister?draft=${o.draft_id}`}>{o.status === 'uncertain' ? 'Sprawdź wynik w kolejce' : 'Otwórz szkic'}</Link>}
            </li>
          ))}
          {!ops?.length && <li className="py-2 text-muted-foreground">Brak operacji.</li>}
        </ul>
      </section>
    </div>
  );
}
