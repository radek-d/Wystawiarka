'use client';
// Kreator oferty na jednym ekranie: zdjęcia (lewo), źródło, treść, kategoria i parametry (środek), kalkulator i działania (prawo).
import { useCallback, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button, buttonVariants } from '@/components/ui/button';
import { DraftStatus, Missing, Pill } from '@/components/common';
import type { Account } from '@/lib/accounts';
import type { OfferContent, ProductFacts } from '@/lib/offerContent';
import type { ParamValue } from '@/lib/allegroParams';
import { saveDraft, type SaveDraftInput } from '@/app/(app)/lister/actions';
import { saveAmazonDelivery } from '@/app/(app)/drafts/actions';
import { SourcePanel, type SourceState } from './SourcePanel';
import { ImageWorkbench } from './ImageWorkbench';
import { SectionEditor, type ChatgptState } from './SectionEditor';
import { CategoryPicker, type PickedCategory } from './CategoryPicker';
import { DynamicParameters } from './DynamicParameters';
import { LiveMarginPanel } from './LiveMarginPanel';

export type DraftRecord = {
  id: string; allegro_account_id: string; status: string; amazon_url: string | null;
  source_data: SourceState['facts'] & { images?: string[]; marketplace?: string; asin?: string };
  title: string | null; content: OfferContent | null;
  category_id: string | null; category_name: string | null; category_path: string | null; category_confirmed: boolean;
  parameters: ParamValue[]; price_gross: number | null; purchase_gross: number | null; purchase_read_at: string | null;
  stock: number; calculation: unknown; last_error: string | null; updated_at: string;
  draft_delivery?: { delivery_date: string | null; delivery_text: string | null; read_at: string | null; checked_at: string | null; error: string | null } | null;
};

const EDITABLE = ['DRAFT', 'PENDING_APPROVAL', 'NEEDS_FIX', 'ERROR'];

export function ListerClient({ account, draft, viewAccountId, aiEnabled, aiProvider, chatgpt }: { account: Account; draft: DraftRecord | null; viewAccountId: string | null; aiEnabled: boolean; aiProvider?: 'claude' | 'gemini' | null; chatgpt: ChatgptState }) {
  const router = useRouter();
  const [draftId, setDraftId] = useState<string | null>(draft?.id ?? null);
  const [status, setStatus] = useState(draft?.status ?? null);
  const [source, setSource] = useState<SourceState>({
    url: draft?.amazon_url ?? '',
    facts: { title: draft?.source_data.title ?? '', brand: draft?.source_data.brand ?? '', bullets: draft?.source_data.bullets ?? [],
      description: draft?.source_data.description ?? '', specs: draft?.source_data.specs ?? [], notes: draft?.source_data.notes ?? '' },
    gallery: draft?.source_data.images ?? [],
    purchaseGross: draft?.purchase_gross != null ? Number(draft.purchase_gross) : null,
    purchaseReadAt: draft?.purchase_read_at ?? null,
    delivery: draft?.draft_delivery?.read_at || draft?.draft_delivery?.checked_at
      ? { text: draft.draft_delivery.delivery_text, date: draft.draft_delivery.delivery_date,
          readAt: (draft.draft_delivery.read_at ?? draft.draft_delivery.checked_at)!, error: draft.draft_delivery.error }
      : null,
  });
  const [content, setContent] = useState<OfferContent | null>(draft?.content ?? null);
  const [category, setCategory] = useState<PickedCategory | null>(draft?.category_id
    ? { id: draft.category_id, name: draft.category_name ?? '', path: draft.category_path ?? '', confirmed: draft.category_confirmed } : null);
  const [params, setParams] = useState<ParamValue[]>(draft?.parameters ?? []);
  const [price, setPrice] = useState<number | null>(draft?.price_gross != null ? Number(draft.price_gross) : null);
  const [missing, setMissing] = useState<string[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const creating = useRef<Promise<string | null> | null>(null);

  const editable = !status || EDITABLE.includes(status);
  const foreignView = viewAccountId && viewAccountId !== account.id;
  const mark = <T,>(set: (v: T) => void) => (v: T) => { set(v); setDirty(true); };

  const payload = useCallback((submit: boolean): SaveDraftInput => ({
    draftId, expectedAccountId: account.id, submit,
    amazonUrl: source.url.trim() || null,
    sourceData: { ...source.facts, images: source.gallery },
    title: content?.title ?? source.facts.title ?? null,
    content, category, parameters: params, priceGross: price,
    purchaseGross: source.purchaseGross, purchaseCurrency: source.purchaseGross != null ? 'PLN' : null, purchaseReadAt: source.purchaseReadAt,
  }), [draftId, account.id, source, content, category, params, price]);

  async function save(submit: boolean) {
    setSaving(true);
    const r = await saveDraft(payload(submit));
    setSaving(false);
    if (!r.ok) { toast.error(r.error); return null; }
    setDirty(false);
    setStatus(r.status);
    setMissing(r.missing);
    if (r.calculationError) toast.warning(`Kalkulacja: ${r.calculationError}`);
    if (!draftId) { setDraftId(r.draftId); router.replace(`/lister?draft=${r.draftId}`, { scroll: false }); }
    // Termin dostawy odczytany w kreatorze zapisujemy przy szkicu (z niego wynika czas wysyłki w Allegro).
    if (source.delivery?.pending) {
      void saveAmazonDelivery({ draftId: r.draftId, deliveryText: source.delivery.text });
      setSource((s) => (s.delivery ? { ...s, delivery: { ...s.delivery, pending: false } } : s));
    }
    toast.success(submit ? `Szkic zapisany na koncie ${account.name} i przekazany do akceptacji` : `Zapisano szkic roboczy (${account.name})`);
    return r.draftId;
  }

  /** Zdjęcia wymagają istniejącego szkicu: przy pierwszym dodaniu zapisujemy szkic roboczy. */
  const ensureDraft = useCallback(async () => {
    if (draftId) return draftId;
    creating.current ??= saveDraft(payload(false)).then((r) => {
      creating.current = null;
      if (!r.ok) { toast.error(r.error); return null; }
      setDraftId(r.draftId);
      setStatus(r.status);
      router.replace(`/lister?draft=${r.draftId}`, { scroll: false });
      return r.draftId;
    });
    return creating.current;
  }, [draftId, payload, router]);

  const facts: ProductFacts = { ...source.facts, brand: source.facts.brand || null };

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">{draftId ? 'Szkic oferty' : 'Nowa oferta'}</h1>
        <Pill tone="info">Konto docelowe: {account.name}</Pill>
        {status && <DraftStatus status={status} />}
        {dirty && <span className="text-xs text-muted-foreground">Niezapisane zmiany</span>}
        <div className="ml-auto flex gap-2">
          <Link href="/drafts" className={buttonVariants({ variant: 'outline' })}>Kolejka szkiców</Link>
        </div>
      </header>
      {foreignView && (
        <p role="status" className="rounded-md border border-warn/30 bg-warn-soft p-2 text-sm text-warn">
          Ten szkic należy do konta {account.name}. Przełączenie widoku nie zmienia jego konta — zapis i publikacja trafią na {account.name}.
        </p>
      )}
      {draft?.last_error && <p role="alert" className="rounded-md border border-bad/30 bg-bad-soft p-2 text-sm text-bad">Ostatni błąd: {draft.last_error}</p>}
      {!editable && (
        <p role="status" className="rounded-md border border-info/30 bg-info-soft p-2 text-sm text-info">
          Szkic jest zaakceptowany lub w trakcie wysyłki do Allegro — edycja jest zablokowana.
        </p>
      )}

      {/* Układ zależny od szerokości obszaru treści (nie okna): pasek boczny zabiera miejsce, więc 3 kolumny dopiero przy ~1150 px treści. */}
      <div className="@container">
      <div className="grid gap-4 @3xl:grid-cols-[minmax(220px,280px)_minmax(0,1fr)] @6xl:grid-cols-[minmax(240px,300px)_minmax(0,1fr)_minmax(260px,320px)]">
        <aside className="min-w-0 space-y-4 @3xl:row-span-2 @6xl:row-span-1" aria-label="Zdjęcia">
          <ImageWorkbench draftId={draftId} ensureDraft={ensureDraft} gallery={source.gallery} editable={editable} />
        </aside>

        <main className="min-w-0 space-y-4">
          <SourcePanel value={source} onChange={mark(setSource)} editable={editable} draftId={draftId} />
          <SectionEditor aiEnabled={aiEnabled} aiProvider={aiProvider} chatgpt={chatgpt} facts={facts} draftId={draftId} content={content} onChange={mark(setContent)} editable={editable} />
          <CategoryPicker accountId={account.id} draftId={draftId} title={content?.title || source.facts.title || ''} facts={facts}
            value={category} onChange={mark(setCategory)} editable={editable} />
          {category?.confirmed && (
            <DynamicParameters aiEnabled={aiEnabled} accountId={account.id} draftId={draftId} categoryId={category.id} facts={facts}
              value={params} onChange={mark(setParams)} editable={editable} />
          )}
        </main>

        <aside className="min-w-0 space-y-4 @3xl:col-start-2 @6xl:col-start-3 @6xl:row-start-1" aria-label="Kalkulacja i działania">
          <LiveMarginPanel accountId={account.id} categoryId={category?.confirmed ? category.id : null}
            purchaseGross={source.purchaseGross} price={price} onPrice={mark(setPrice)} editable={editable} />
          <section className="space-y-2 rounded-xl border bg-background p-4">
            <h2 className="font-medium">Działania</h2>
            {missing && missing.length > 0 && <Missing>{missing.join(', ')}</Missing>}
            <Button className="w-full" disabled={!editable || saving} onClick={() => save(true)}>
              {saving ? 'Zapisywanie…' : `Zapisz szkic — ${account.name}`}
            </Button>
            <Button className="w-full" variant="outline" disabled={!editable || saving} onClick={() => save(false)}>
              Zapisz jako roboczy
            </Button>
            <p className="text-xs text-muted-foreground">
              „Zapisz szkic” przekazuje go do kolejki akceptacji konta {account.name}. Utworzenie oferty w Allegro wymaga osobnej akceptacji.
            </p>
          </section>
        </aside>
      </div>
      </div>
    </div>
  );
}
