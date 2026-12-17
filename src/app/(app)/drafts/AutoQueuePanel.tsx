'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Play, Square } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Pill } from '@/components/common';
import { useHelperStatus } from '@/components/chatgptHelper';
import { api, ApiError } from '@/lib/clientApi';
import { autoGenerateOffer, autoSelectCategory, autoSuggestParameters, type AiRuntime } from '@/lib/autoAiClient';
import { isExtensionReady, pingExtension, importViaExtension, type ExtensionAmazonPayload } from '@/lib/extensionBridge';
import { daysBetween, parseDeliveryDate } from '@/lib/amazonDelivery';
import { canResume, parseBatchAmazonUrls, type AutoQueueMeta } from '@/lib/autoQueueHelpers';
import type { AmazonLink, AmazonProduct } from '@/lib/amazonSource';
import type { ProductFacts } from '@/lib/offerContent';
import type { draftImages, saveDraft } from '@/app/(app)/lister/actions';
import type { AutoQueueCollected, createQueuedDrafts } from './actions';

// Zapisy kolejki przez zwykłe zapytania HTTP (nie akcje serwera), żeby trwający wsad nie wstrzymywał przełączania stron.
type Ret<F extends (...a: never[]) => unknown> = Awaited<ReturnType<F>>;
const queueCall = <T,>(op: 'claim' | 'stage' | 'images' | 'save' | 'create' | 'delivery', input: unknown) => api<T>('/api/drafts/queue', { json: { op, input } });
/** Tyle linków wsad przerabia naraz. */
const PARALLEL = 4;
/** Blokada przeglądarki trzymana, gdy któraś karta pracuje nad kolejką. Znika sama po zamknięciu karty. */
const QUEUE_LOCK = 'wystawiarka-kolejka';
const queueBusyInBrowser = async () => !!(await navigator.locks?.query())?.held?.some((l) => l.name === QUEUE_LOCK);
/** Co tyle sprawdzamy, czy jest co wznowić (przerwany szkic można wznowić dopiero po kilku minutach). */
const RESUME_CHECK_MS = 60_000;

/** Szkic z kolejki zapisany w bazie: wznawiamy tylko własne, bo kolejka drugiej osoby może pracować na jej komputerze. */
export type StoredQueueItem = { draftId: string; url: string | null; meta: AutoQueueMeta | null; mine: boolean };

type ImportResponse = {
  link: AmazonLink;
  product: AmazonProduct | null;
  importError: { code: string; message: string } | null;
};

type CommissionSuggestResponse = {
  suggestion: null | { priceGross: number };
};

export type AutoQueueRunner = {
  extensionActive: boolean;
  aiLabel: string;
  aiReady: boolean;
  running: boolean;
  activeDraftId: string | null;
  /** Szkice przetwarzane teraz (kolejka pracuje na PARALLEL pozycjach naraz). */
  activeIds: string[];
  liveStages: Record<string, AutoQueueMeta>;
  remainingCount: number;
  /** Szkice z przerwanej kolejki, które czekają na wznowienie. */
  waitingCount: number;
  /** `products`: karty odczytane już przez agenta (klucz to link). Takie szkice nie otwierają karty ponownie i nie szukają wariantów. */
  enqueueUrls: (rawText: string, products?: Map<string, ExtensionAmazonPayload>) => Promise<{ ok: boolean; created: number; skipped: number }>;
  retryDraft: (draftId: string, url: string) => Promise<void>;
  stopQueue: () => void;
};

type QueueItem = { draftId: string; url: string; extensionProduct?: ExtensionAmazonPayload; variant?: boolean; manual?: boolean };

/** Warianty z terminem dostawy różnym od głównego o najwyżej tyle dni dostają własny szkic. */
const VARIANT_MAX_DELIVERY_DIFF_DAYS = 1;
const MAX_VARIANTS = 20;

function describeError(e: unknown, fallback: string): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error && e.message) return e.message;
  return fallback;
}

export function useAutoQueueRunner(opts: {
  accountId: string;
  aiEnabled: boolean;
  aiProvider?: 'claude' | 'gemini' | null;
  chatgpt: 'unconfigured' | 'disconnected' | 'ready';
  stored: StoredQueueItem[];
}): AutoQueueRunner {
  const router = useRouter();
  const { status: helperStatus } = useHelperStatus();
  const [extensionActive, setExtensionActive] = useState(false);
  const [running, setRunning] = useState(false);
  const [activeIds, setActiveIds] = useState<string[]>([]);
  const activeDraftId = activeIds[0] ?? null;
  const [liveStages, setLiveStages] = useState<Record<string, AutoQueueMeta>>({});
  const [remainingCount, setRemainingCount] = useState(0);

  const queueRef = useRef<QueueItem[]>([]);
  const seenAsinsRef = useRef(new Set<string>());
  const processingRef = useRef(false);
  const stopRef = useRef(false);

  const helperReady = helperStatus.state === 'connected' && helperStatus.planUsage;
  const runtime: AiRuntime = useMemo(
    () => ({
      aiEnabled: opts.aiProvider === 'claude' || (opts.aiProvider === undefined && opts.aiEnabled),
      geminiEnabled: opts.aiProvider === 'gemini',
      chatgpt: opts.chatgpt,
      helperReady,
    }),
    [opts.aiEnabled, opts.aiProvider, opts.chatgpt, helperReady],
  );
  const runtimeRef = useRef(runtime);
  useEffect(() => {
    runtimeRef.current = runtime;
  }, [runtime]);

  useEffect(() => {
    let cancelled = false;
    void pingExtension(1200).then((ok) => {
      if (!cancelled) setExtensionActive(ok || isExtensionReady());
    });
    const onFocus = () => {
      void pingExtension(1000).then((ok) => {
        if (!cancelled) setExtensionActive(ok || isExtensionReady());
      });
    };
    window.addEventListener('focus', onFocus);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  const aiLabel = opts.aiProvider === 'gemini'
    ? 'Gemini'
    : opts.aiProvider === 'claude' || opts.aiEnabled
      ? 'Claude'
      : opts.chatgpt === 'ready' || helperReady
        ? 'ChatGPT'
        : 'brak';
  const aiReady = aiLabel !== 'brak';

  const setStage = useCallback(async (draftId: string, meta: AutoQueueMeta, collected?: AutoQueueCollected) => {
    const step = meta.step.slice(0, 200);
    const error = meta.error ? meta.error.slice(0, 500) : null;
    setLiveStages((prev) => ({ ...prev, [draftId]: { ...meta, step, error } }));
    await queueCall('stage', { draftId, state: meta.state, step, error, collected }).catch(() => {});
  }, []);

  /**
   * Dla każdego innego wariantu karty (kolor, rozmiar…) odczytuje przez wtyczkę jego termin dostawy i dodaje do kolejki
   * te, których dostawa różni się od głównej najwyżej o 1 dzień. Zwraca krótką notkę do kroku szkicu głównego.
   */
  const queueVariants = useCallback(async (draftId: string, product: AmazonProduct): Promise<string | null> => {
    const others = (product.variants ?? []).filter((v) => !seenAsinsRef.current.has(v.asin)).slice(0, MAX_VARIANTS);
    if (!others.length) return null;
    const mainDate = parseDeliveryDate(product.deliveryText, product.readAt);
    if (!mainDate) return `Warianty (${others.length}) pominięte: brak terminu dostawy na Amazon`;
    if (!(isExtensionReady() || (await pingExtension(1500)))) return `Warianty (${others.length}) pominięte: wtyczka nieaktywna`;
    const matching: { url: string; extensionProduct: ExtensionAmazonPayload }[] = [];
    let skipped = 0;
    for (const [i, v] of others.entries()) {
      if (stopRef.current) break;
      seenAsinsRef.current.add(v.asin);
      await setStage(draftId, { state: 'running', step: `Sprawdzanie wariantów ${i + 1}/${others.length}: ${v.label}` });
      const url = `https://www.${product.link.marketplace}/dp/${v.asin}`;
      try {
        const raw = await importViaExtension(url);
        const date = parseDeliveryDate(raw.deliveryText, new Date().toISOString());
        if (date && daysBetween(mainDate, date) <= VARIANT_MAX_DELIVERY_DIFF_DAYS) matching.push({ url, extensionProduct: raw });
        else skipped++;
      } catch {
        skipped++;
      }
    }
    let added = 0;
    if (matching.length) {
      const res = await queueCall<Ret<typeof createQueuedDrafts>>('create', { accountId: opts.accountId, urls: matching.map((m) => m.url), skipExisting: true });
      if (res.ok) {
        for (const it of res.items) {
          setLiveStages((prev) => ({ ...prev, [it.draftId]: { state: 'queued', step: 'Wariant — oczekuje w kolejce' } }));
          queueRef.current.push({ draftId: it.draftId, url: it.url, variant: true, extensionProduct: matching.find((m) => m.url === it.url)?.extensionProduct });
        }
        added = res.items.length;
        skipped += res.skipped.length;
        setRemainingCount(queueRef.current.length);
      }
    }
    return `Warianty: dodano ${added}, pominięto ${skipped} (inny termin dostawy, brak dostępności lub już są)`;
  }, [opts.accountId, setStage]);

  const runDraftPipeline = useCallback(async ({ draftId, url, extensionProduct, variant, manual }: QueueItem) => {
    const rt = runtimeRef.current;
    try {
      if (!(await queueCall<boolean>('claim', { draftId, manual }))) {
        // Szkic robi już inna karta albo ktoś go dokończył: pokazujemy stan z bazy.
        if (manual) toast.info('Ten szkic jest właśnie przygotowywany w innej karcie. Jeśli się przerwał, spróbuj ponownie za kilka minut.');
        setLiveStages((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => id !== draftId)));
        router.refresh();
        return;
      }
      // 1/5 Pobieranie z Amazon (wariant ma już dane odczytane przy sprawdzaniu terminu dostawy)
      await setStage(draftId, { state: 'running', step: '1/5 Pobieranie z Amazon…' });
      let imp = await api<ImportResponse>('/api/amazon/import', { json: extensionProduct ? { url, extensionProduct } : { url } });
      if (!imp.product) {
        const hasExt = isExtensionReady() || (await pingExtension(1500));
        if (hasExt) {
          setExtensionActive(true);
          try {
            const extensionProduct = await importViaExtension(url);
            imp = await api<ImportResponse>('/api/amazon/import', { json: { url, extensionProduct } });
          } catch (extErr) {
            const reason = describeError(extErr, imp.importError?.message ?? 'Nie udało się odczytać produktu z Amazon.');
            await setStage(draftId, { state: 'error', step: '1/5 Błąd odczytu Amazon', error: reason });
            router.refresh();
            return;
          }
        }
      }
      if (!imp.product) {
        const reason = imp.importError?.message ?? 'Amazon zablokował odczyt lub nie rozpoznano produktu.';
        await setStage(draftId, { state: 'error', step: '1/5 Błąd odczytu Amazon', error: reason });
        router.refresh();
        return;
      }

      const product = imp.product;
      const link = imp.link;
      const facts: ProductFacts = {
        title: product.title,
        brand: product.brand,
        bullets: product.bullets,
        description: product.description,
        specs: product.specs,
      };

      // 2/5 Wgrywanie zdjęć (tylko gdy szkic nie ma jeszcze zdjęć)
      const pln = product.price != null && product.currency === 'PLN';
      await setStage(draftId, { state: 'running', step: '2/5 Wgrywanie zdjęć…' }, {
        sourceData: { ...facts, images: product.images }, title: product.title.slice(0, 200),
        purchaseGross: pln ? product.price : null, purchaseReadAt: pln ? product.readAt : null,
      });
      if (product.images.length > 0) {
        const currentImgs = await queueCall<Ret<typeof draftImages>>('images', draftId).catch(() => ({ images: [] }));
        if (currentImgs.images.length === 0) {
          await api(`/api/drafts/${draftId}/images`, {
            json: { sourceUrls: product.images.slice(0, 8) },
          }).catch(() => null);
        }
      }

      // 3/5 Dobór kategorii Allegro
      await setStage(draftId, { state: 'running', step: '3/5 Dobór kategorii Allegro…' });
      const cat = await autoSelectCategory({
        accountId: opts.accountId,
        title: product.title,
        facts,
        draftId,
        runtime: rt,
      });

      // 4/5 Generowanie opisu i parametrów AI
      await setStage(draftId, { state: 'running', step: '4/5 Generowanie opisu i parametrów AI…' }, { category: cat });
      const [offerRes, paramsRes] = await Promise.all([
        autoGenerateOffer({ facts, draftId, runtime: rt }),
        autoSuggestParameters({
          accountId: opts.accountId,
          categoryId: cat.id,
          facts,
          draftId,
          runtime: rt,
        }),
      ]);

      if (offerRes.status === 'insufficient_data') {
        await queueCall<Ret<typeof saveDraft>>('save', {
          draftId,
          expectedAccountId: opts.accountId,
          submit: false,
          amazonUrl: link.url,
          sourceData: {
            ...facts,
            images: product.images,
            autoQueue: {
              state: 'error',
              step: '4/5 Za mało danych do opisu',
              error: `AI wymaga uzupełnienia danych: ${offerRes.missing}`,
              updatedAt: new Date().toISOString(),
            },
          },
          title: product.title.slice(0, 200),
          category: { ...cat, confirmed: true },
          parameters: paramsRes.suggestions,
          purchaseGross: product.price != null && product.currency === 'PLN' ? product.price : null,
          purchaseCurrency: product.price != null && product.currency === 'PLN' ? 'PLN' : null,
          purchaseReadAt: product.price != null && product.currency === 'PLN' ? product.readAt : null,
        });
        setLiveStages((prev) => ({
          ...prev,
          [draftId]: {
            state: 'error',
            step: '4/5 Za mało danych do opisu',
            error: `AI wymaga uzupełnienia danych: ${offerRes.missing}`,
          },
        }));
        router.refresh();
        return;
      }

      // 5/5 Kalkulacja ceny ,99 i zapis (tylko PLN dla kosztu zakupu)
      await setStage(draftId, { state: 'running', step: '5/5 Kalkulacja ceny ,99 i zapis…' });
      const isPln = product.price != null && product.currency === 'PLN';
      const purchaseGross = isPln ? product.price : null;
      const purchaseReadAt = isPln ? product.readAt : null;

      let priceGross: number | null = null;
      if (purchaseGross != null) {
        try {
          const comm = await api<CommissionSuggestResponse>('/api/allegro/commission', {
            json: {
              account: opts.accountId,
              categoryId: cat.id,
              priceGross: Math.max(purchaseGross, 1),
              purchaseGross,
              suggest: true,
            },
          });
          priceGross = comm.suggestion?.priceGross ?? null;
        } catch {
          priceGross = null;
        }
      }

      const nonPlnNote = !isPln && product.price != null && product.currency
        ? `Cena na Amazon jest w ${product.currency} (${product.price}) — nie przeliczono na PLN. Wpisz koszt zakupu w PLN.`
        : null;
      const readyStep = nonPlnNote
        ? `Gotowe — brak kosztu w PLN (Amazon: ${product.currency})`
        : 'Gotowe do weryfikacji (Zdjęcia + Cena + EAN)';

      const saved = await queueCall<Ret<typeof saveDraft>>('save', {
        draftId,
        expectedAccountId: opts.accountId,
        submit: true,
        amazonUrl: link.url,
        sourceData: {
          ...facts,
          images: product.images,
          autoQueue: {
            state: 'ready',
            step: readyStep,
            error: nonPlnNote,
            updatedAt: new Date().toISOString(),
          },
        },
        content: offerRes.content,
        category: { ...cat, confirmed: true },
        parameters: paramsRes.suggestions,
        priceGross,
        purchaseGross,
        purchaseCurrency: purchaseGross != null ? 'PLN' : null,
        purchaseReadAt,
      });

      if (!saved.ok) {
        await setStage(draftId, { state: 'error', step: '5/5 Błąd zapisu szkicu', error: saved.error });
      } else {
        setLiveStages((prev) => ({
          ...prev,
          [draftId]: { state: 'ready', step: readyStep, error: nonPlnNote },
        }));
        // Termin dostawy z amazon.pl zapisujemy od razu (z niego wynika czas wysyłki w Allegro).
        if (product.deliveryText !== undefined) await queueCall('delivery', { draftId, deliveryText: product.deliveryText?.slice(0, 300) ?? null }).catch(() => {});
        if (!variant && product.variants?.length) {
          seenAsinsRef.current.add(link.asin);
          const note = await queueVariants(draftId, product).catch((e) => `Warianty: błąd sprawdzania (${describeError(e, 'nieznany')})`);
          if (note) {
            await setStage(draftId, { state: 'ready', step: `${readyStep} · ${note}`, error: nonPlnNote });
            toast.info(note);
          }
        }
      }
      router.refresh();
    } catch (e) {
      const reason = describeError(e, 'Nieoczekiwany błąd przygotowania szkicu.');
      await setStage(draftId, { state: 'error', step: 'Błąd automatu', error: reason });
      router.refresh();
    }
  }, [opts.accountId, queueVariants, router, setStage]);

  const drainQueue = useCallback(async () => {
    if (processingRef.current) return;
    processingRef.current = true;
    stopRef.current = false;
    setRunning(true);
    try {
      const worker = async () => {
        while (queueRef.current.length > 0 && !stopRef.current) {
          const next = queueRef.current.shift()!;
          setRemainingCount(queueRef.current.length);
          setActiveIds((ids) => [...ids, next.draftId]);
          try {
            await runDraftPipeline(next);
          } finally {
            setActiveIds((ids) => ids.filter((x) => x !== next.draftId));
          }
        }
      };
      const work = () => Promise.all(Array.from({ length: PARALLEL }, worker));
      // Blokada współdzielona nikogo nie wstrzymuje, tylko mówi innym kartom, że kolejka już pracuje.
      await (navigator.locks ? navigator.locks.request(QUEUE_LOCK, { mode: 'shared' }, work) : work());
    } finally {
      processingRef.current = false;
      setActiveIds([]);
      setRemainingCount(queueRef.current.length);
      setRunning(false);
    }
  }, [runDraftPipeline]);

  const enqueueUrls = useCallback(async (rawText: string, products?: Map<string, ExtensionAmazonPayload>) => {
    const parsed = parseBatchAmazonUrls(rawText);
    if (parsed.valid.length === 0) {
      toast.error('Nie znaleziono poprawnych linków produktów Amazon (wymagany ASIN).');
      return { ok: false, created: 0, skipped: parsed.invalid.length };
    }
    const res = await queueCall<Ret<typeof createQueuedDrafts>>('create', {
      accountId: opts.accountId,
      urls: parsed.valid.map((v) => v.url),
      skipExisting: !!products,
    });
    if (!res.ok) {
      toast.error(res.error);
      return { ok: false, created: 0, skipped: parsed.invalid.length };
    }
    const skippedTotal = parsed.invalid.length + res.skipped.length;
    if (skippedTotal > 0) {
      toast.warning(`Dodano ${res.items.length} linków; pominięto ${skippedTotal} (${products ? 'mają już szkic' : 'nieprawidłowe lub ponad limit 30'}).`);
    } else {
      toast.success(`Dodano ${res.items.length} ${res.items.length === 1 ? 'link' : 'linków'} do kolejki.`);
    }

    for (const it of res.items) {
      setLiveStages((prev) => ({
        ...prev,
        [it.draftId]: { state: 'queued', step: 'Oczekuje w kolejce' },
      }));
      queueRef.current.push({ draftId: it.draftId, url: it.url, ...(products && { extensionProduct: products.get(it.url), variant: true }) });
      seenAsinsRef.current.add(it.asin);
    }
    setRemainingCount(queueRef.current.length);
    router.refresh();
    void drainQueue();
    return { ok: true, created: res.items.length, skipped: skippedTotal };
  }, [drainQueue, opts.accountId, router]);

  // Wznowienie po powrocie: pozycje zapisane w bazie, których nikt nie przetwarza. Bez wtyczki i AI nie zaczynamy, bo każdy szkic skończyłby się błędem.
  const resumable = useMemo(() => opts.stored.filter((s) => s.mine && s.url), [opts.stored]);
  const [waitingCount, setWaitingCount] = useState(0);
  const offeredRef = useRef(new Set<string>());
  const resume = useCallback(async () => {
    if (processingRef.current || (await queueBusyInBrowser())) { setWaitingCount(0); return; }
    // Ta sama pozycja w tym samym stanie jest podejmowana raz, żeby nieudana rezerwacja nie wracała co minutę.
    const items = resumable.filter((s) => canResume(s.meta, Date.now()) && !offeredRef.current.has(`${s.draftId}:${s.meta?.updatedAt}`));
    if (!items.length || !extensionActive || !aiReady) { setWaitingCount(items.length); return; }
    if (processingRef.current) return;
    for (const s of items) {
      offeredRef.current.add(`${s.draftId}:${s.meta?.updatedAt}`);
      queueRef.current.push({ draftId: s.draftId, url: s.url!, variant: s.meta?.variant });
    }
    setWaitingCount(0);
    setRemainingCount(queueRef.current.length);
    toast.info(`Wznawiam przerwaną kolejkę (szkice: ${items.length}).`);
    void drainQueue();
  }, [aiReady, drainQueue, extensionActive, resumable]);
  useEffect(() => {
    const first = setTimeout(() => void resume(), 1500);
    const timer = setInterval(() => void resume(), RESUME_CHECK_MS);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [resume]);

  const retryDraft = useCallback(async (draftId: string, url: string) => {
    if (activeIds.includes(draftId) || queueRef.current.some((q) => q.draftId === draftId)) {
      return;
    }
    setLiveStages((prev) => ({
      ...prev,
      [draftId]: { state: 'queued', step: 'Oczekuje na ponowienie…' },
    }));
    queueRef.current.push({ draftId, url, manual: true, variant: opts.stored.find((s) => s.draftId === draftId)?.meta?.variant });
    setRemainingCount(queueRef.current.length);
    void drainQueue();
  }, [activeIds, drainQueue, opts.stored]);

  const stopQueue = useCallback(() => {
    stopRef.current = true;
    // Zapis w bazie, żeby zatrzymana ręcznie kolejka nie wznowiła się sama przy następnym wejściu.
    for (const q of queueRef.current) void setStage(q.draftId, { state: 'error', step: 'Zatrzymano', error: 'Kolejka zatrzymana ręcznie. Użyj przycisku „Ponów”, żeby przygotować ten szkic.' });
    queueRef.current = [];
    setRemainingCount(0);
    toast.info('Zatrzymywanie kolejki po zakończeniu bieżących szkiców…');
  }, [setStage]);

  return {
    extensionActive,
    aiLabel,
    aiReady,
    running,
    activeDraftId,
    activeIds,
    liveStages,
    remainingCount,
    waitingCount,
    enqueueUrls,
    retryDraft,
    stopQueue,
  };
}

/** Konto docelowe oraz gotowość wtyczki i AI. */
export function QueuePills({ accountName, runner }: { accountName: string; runner: AutoQueueRunner }) {
  return (
    <>
      <Pill tone="neutral">Konto: {accountName}</Pill>
      <Pill tone={runner.extensionActive ? 'ok' : 'warn'}>
        {runner.extensionActive ? 'Wtyczka aktywna' : 'Brak wtyczki'}
      </Pill>
      {!runner.extensionActive && <a href="/settings/ai#instalacja" className="text-xs underline">Zainstaluj wtyczkę</a>}
      <Pill tone={runner.aiReady ? 'ok' : 'bad'}>AI: {runner.aiLabel}</Pill>
    </>
  );
}

/** Bieżący krok kolejki i przycisk zatrzymania. */
export function QueueProgress({ runner }: { runner: AutoQueueRunner }) {
  const stage = runner.activeDraftId ? runner.liveStages[runner.activeDraftId] : null;
  if (!runner.running) {
    return runner.waitingCount > 0 ? (
      <p role="status" className="text-xs text-warn">
        Przerwana kolejka czeka (szkice: {runner.waitingCount}). Wznowi się sama, gdy {!runner.extensionActive ? 'wtyczka będzie aktywna w tej przeglądarce' : 'będzie dostępne AI do opisów'}.
      </p>
    ) : null;
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button type="button" variant="outline" size="sm" onClick={runner.stopQueue}>
        <Square className="mr-1.5 size-3.5" /> Zatrzymaj kolejkę
      </Button>
      {stage && (
        <span role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" />
          {stage.step}
          {runner.remainingCount > 0 && ` (w kolejce: ${runner.remainingCount})`}
        </span>
      )}
      <span className="text-xs text-muted-foreground">Kolejka pracuje w tej karcie. Po jej zamknięciu dokończy się sama, gdy wrócisz do Szkiców lub Mojej listy.</span>
    </div>
  );
}

export function AutoQueuePanel({
  accountName,
  runner,
}: {
  accountName: string;
  runner: AutoQueueRunner;
}) {
  const [text, setText] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const preview = useMemo(() => parseBatchAmazonUrls(text), [text]);

  async function handleSubmit() {
    if (preview.valid.length === 0 || submitting) return;
    setSubmitting(true);
    try {
      const res = await runner.enqueueUrls(text);
      if (res.ok) setText('');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="space-y-3 rounded-xl border bg-background p-4" aria-labelledby="auto-queue-h">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="auto-queue-h" className="font-medium">Automatyczna kolejka z linków Amazon</h2>
        <QueuePills accountName={accountName} runner={runner} />
      </div>

      <p className="text-xs text-muted-foreground">
        Wklej jeden lub wiele linków Amazon (po jednym w linii, maks. 30 naraz). Automat pobierze produkt, wgra zdjęcia, dobierze kategorię, wygeneruje opis i parametry oraz wyliczy cenę ,99. Następnie sprawdzisz tylko Zdjęcia, Cenę i EAN. Warianty produktu (kolor, rozmiar…) z dostawą w tym samym terminie lub o dzień później dostaną własne szkice.
      </p>

      <Textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={'https://www.amazon.pl/dp/B0...\nhttps://www.amazon.pl/dp/B0...'}
        rows={3}
        disabled={submitting}
        aria-label="Linki produktów Amazon do automatycznej kolejki"
      />

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          disabled={submitting || preview.valid.length === 0}
          onClick={handleSubmit}
          className="h-auto min-h-9 max-w-full whitespace-normal"
        >
          {submitting ? <Loader2 className="mr-1.5 size-4 animate-spin" /> : <Play className="mr-1.5 size-4" />}
          Dodaj do kolejki i przygotuj automatycznie
          {preview.valid.length > 0 && ` (${preview.valid.length})`}
        </Button>

        {preview.invalid.length > 0 && (
          <span className="text-xs text-warn">
            Pominiętych nierozpoznanych linii: {preview.invalid.length}
          </span>
        )}
      </div>
      <QueueProgress runner={runner} />

      {!runner.aiReady && (
        <p className="text-xs text-bad">
          Automat nie ma teraz czym pisać opisów. Uruchom pomocnika ChatGPT (zakładka Generowanie ofert) albo poproś administratora o włączenie AI.
        </p>
      )}
    </section>
  );
}
