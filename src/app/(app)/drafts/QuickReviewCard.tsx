'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { ArrowLeft, ArrowRight, Check, Loader2, Pencil, Plus, Star, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Pill } from '@/components/common';
import { api, ApiError } from '@/lib/clientApi';
import type { AllegroParameter } from '@/lib/allegroClient';
import { blockingMissing, enforceFixedParameters, fieldsToFill, findEanParam, isValidGtin, normalizeGtin, type ParamValue } from '@/lib/allegroParams';
import { applyEanToParameters, applyParamInputs } from '@/lib/autoQueueHelpers';
import { formatPct, formatPLN } from '@/lib/pricingCalculator';
import { confirmImages, draftImages } from '@/app/(app)/lister/actions';
import { eanInCatalog, setDraftQuickFields } from './actions';
import { amazonThumb } from '@/lib/safeUrl';
import { hasForbiddenTitleWord, unverifiedNumbers, validateOfferContent, withoutForbiddenWords, type OfferContent, type ProductFacts } from '@/lib/offerContent';
import { CategoryPicker, type PickedCategory } from '@/components/lister/CategoryPicker';
import type { ChatgptState } from '@/components/lister/SectionEditor';

const SectionEditor = dynamic(() => import('@/components/lister/SectionEditor').then((m) => m.SectionEditor), { ssr: false });
const ImageEditor = dynamic(() => import('@/components/lister/ImageEditor').then((m) => m.ImageEditor), { ssr: false });

type Img = {
  id: string;
  position: number;
  url: string | null;
  originalUrl: string | null;
  source: string;
  source_url: string | null;
};

type ImgState = {
  loading: boolean;
  images: Img[];
  version: number;
  review: { at: string; by: string | null } | null;
};

export type QuickReviewDraft = {
  id: string;
  status: string;
  title: string | null;
  price: number | null;
  purchaseGross: number | null;
  marginPct: number | null;
  meetsThreshold: boolean | null;
  requiredMarginPct: number | null;
  imageCount: number;
  reviewed: boolean;
  missing: string[];
  updatedAt: string;
  ean: string;
  accountId: string;
  category: PickedCategory | null;
  parameters: ParamValue[];
  hasContent: boolean;
  /** Treść tylko wtedy, gdy łamie zasady oferty. */
  content: OfferContent | null;
  facts: ProductFacts;
  lastError: string | null;
  amazonGallery: string[];
};

const MAX_IMAGES = 16;

function parsePriceInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed.replace(',', '.').replace(/\s/g, ''));
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 100) / 100;
}

/** Braki, które uzupełni zapis wpisanego EAN (sam kod oraz Model i Kod producenta, które go powtarzają). */
const filledByEan = (m: string) => m === 'właściwy EAN'
  || (m.startsWith('parametry: ') && m.slice(11).split(', ').every((n) => /^((ean|gtin)\b.*|model|kod producenta)$/i.test(n)));

function errorText(e: unknown, fallback: string): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error && e.message) return e.message;
  return fallback;
}

export function QuickReviewCard({
  draft,
  ai,
  onApprove,
  onChanged,
  onFixed,
}: {
  draft: QuickReviewDraft;
  ai: { aiEnabled: boolean; aiProvider?: 'claude' | 'gemini' | null; chatgpt: ChatgptState };
  onApprove: (fresh: { id: string; updatedAt: string; price: number }) => void;
  onChanged: () => void;
  /** Zapis poprawionego lub uzupełnionego szkicu: serwer przestawił go na „Do decyzji”. */
  onFixed: () => void;
}) {
  const [imgState, setImgState] = useState<ImgState>({
    loading: true,
    images: [],
    version: 0,
    review: null,
  });
  const [imgBusy, setImgBusy] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<{ img: Img; n: number } | null>(null);
  const [showGallery, setShowGallery] = useState(false);

  const [priceText, setPriceText] = useState(draft.price != null ? draft.price.toFixed(2).replace('.', ',') : '');
  const [savedPrice, setSavedPrice] = useState<number | null>(draft.price);
  const [eanText, setEanText] = useState(draft.ean);
  const [catalog, setCatalog] = useState<Awaited<ReturnType<typeof eanInCatalog>> | null>(null);
  const checkCatalog = useCallback((ean: string) => {
    if (!ean) { setCatalog(null); return; }
    void eanInCatalog({ draftId: draft.id, ean }).then(setCatalog);
  }, [draft.id]);
  // EAN zapisany wcześniej (np. przez kolejkę) też sprawdzamy od razu po otwarciu karty.
  useEffect(() => {
    if (!draft.ean) return;
    let stale = false;
    void eanInCatalog({ draftId: draft.id, ean: draft.ean }).then((r) => { if (!stale) setCatalog(r); });
    return () => { stale = true; };
  }, [draft.id, draft.ean]);
  const [savedEan, setSavedEan] = useState(draft.ean);
  const [localUpdatedAt, setLocalUpdatedAt] = useState<string | null>(null);
  const updatedAt = localUpdatedAt && localUpdatedAt > draft.updatedAt ? localUpdatedAt : draft.updatedAt;
  const [margin, setMargin] = useState({
    marginPct: draft.marginPct,
    meetsThreshold: draft.meetsThreshold,
    requiredMarginPct: draft.requiredMarginPct,
  });
  const [savingFields, setSavingFields] = useState(false);

  // Pola pokazywane tylko, gdy szkic ich nie ma: tytuł i opis, kategoria, koszt zakupu.
  const [content, setContent] = useState(draft.content);
  const [savedContent, setSavedContent] = useState(draft.content);
  const [category, setCategory] = useState(draft.category);
  const [savedCategory, setSavedCategory] = useState(draft.category);
  const [purchaseText, setPurchaseText] = useState('');
  const [savedPurchase, setSavedPurchase] = useState(draft.purchaseGross);

  // Wymagane parametry kategorii, których brakuje w szkicu.
  const [loadedDefs, setLoadedDefs] = useState<{ categoryId: string; defs: AllegroParameter[] } | null>(null);
  const categoryId = category?.confirmed ? category.id : undefined;
  const defs = loadedDefs && loadedDefs.categoryId === categoryId ? loadedDefs.defs : null;
  const [defsError, setDefsError] = useState<string | null>(null);
  const [params, setParams] = useState(draft.parameters);
  const [paramInputs, setParamInputs] = useState<Record<string, string>>({});
  const loadDefs = useCallback(() => {
    if (!categoryId) return;
    api<{ parameters?: AllegroParameter[] }>(`/api/allegro/categories?account=${draft.accountId}&id=${categoryId}&parameters=1`)
      .then((r) => { setLoadedDefs({ categoryId, defs: r.parameters ?? [] }); setDefsError(null); })
      .catch((e) => setDefsError(errorText(e, 'Nie udało się pobrać parametrów kategorii')));
  }, [draft.accountId, categoryId]);
  useEffect(() => { loadDefs(); }, [loadDefs]);

  const reloadImages = useCallback(async () => {
    const r = await draftImages(draft.id);
    setImgState({
      loading: false,
      images: r.images,
      version: r.imageSetVersion,
      review: r.review,
    });
    return r.imageSetVersion;
  }, [draft.id]);

  useEffect(() => {
    let stale = false;
    draftImages(draft.id)
      .then((r) => {
        if (!stale) {
          setImgState({
            loading: false,
            images: r.images,
            version: r.imageSetVersion,
            review: r.review,
          });
        }
      })
      .catch(() => {
        if (!stale) setImgState((prev) => ({ ...prev, loading: false }));
      });
    return () => { stale = true; };
  }, [draft.id]);

  const editable = ['DRAFT', 'PENDING_APPROVAL', 'NEEDS_FIX', 'ERROR'].includes(draft.status);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  /** Nowa kolejność zdjęć (strzałki, gwiazdka, przeciąganie). Jak każda zmiana zestawu wymaga ponownego zatwierdzenia zdjęć. */
  const moveImage = (from: number, to: number) => {
    if (from === to || to < 0 || to >= imgState.images.length) return;
    const ids = imgState.images.map((x) => x.id);
    const [x] = ids.splice(from, 1);
    ids.splice(to, 0, x);
    void runImageOp('order', () => api(`/api/drafts/${draft.id}/images`, { method: 'PATCH', json: { order: ids } }));
  };

  async function runImageOp(label: string, fn: () => Promise<unknown>) {
    setImgBusy(label);
    try {
      await fn();
      await reloadImages();
      onChanged();
    } catch (e) {
      toast.error(errorText(e, 'Operacja na zdjęciach nie powiodła się'));
    } finally {
      setImgBusy(null);
    }
  }

  // Liczymy tylko zaznaczone, które nadal są w szkicu (po usunięciu pojedynczym id może zostać w zbiorze).
  const pickedCount = imgState.images.filter((x) => picked.has(x.id)).length;

  async function deletePicked() {
    const ids = imgState.images.filter((x) => picked.has(x.id)).map((x) => x.id);
    if (!ids.length || !window.confirm(`Usunąć ${ids.length} zdj. ze szkicu?`)) return;
    await runImageOp('delete', async () => {
      for (const id of ids) await api(`/api/drafts/${draft.id}/images?image=${id}`, { method: 'DELETE' });
    });
    setPicked(new Set());
  }

  async function handleConfirmImages() {
    // Zaznaczone zdjęcia = te, które idą do Allegro. Niezaznaczone usuwamy ze szkicu przed zatwierdzeniem.
    const drop = pickedCount > 0 ? imgState.images.filter((x) => !picked.has(x.id)) : [];
    if (drop.length && !window.confirm(`Do oferty trafi ${pickedCount} zaznaczonych zdj. Pozostałe ${drop.length} usunę ze szkicu (zdjęcia z Amazon można dodać ponownie). Kontynuować?`)) return;
    setImgBusy('review');
    try {
      let version = imgState.version;
      if (drop.length) {
        for (const x of drop) await api(`/api/drafts/${draft.id}/images?image=${x.id}`, { method: 'DELETE' });
        version = await reloadImages();
        setPicked(new Set());
      }
      const r = await confirmImages(draft.id, version);
      if (r.ok) {
        toast.success('Potwierdzono przegląd zdjęć');
        await reloadImages();
        onChanged();
      } else {
        toast.error(r.error ?? 'Nie udało się potwierdzić przeglądu zdjęć');
        if (r.code === 'STALE') await reloadImages();
      }
    } catch (e) {
      toast.error(errorText(e, 'Nie udało się usunąć niezaznaczonych zdjęć'));
      await reloadImages();
    } finally {
      setImgBusy(null);
    }
  }

  const parsedPrice = useMemo(() => parsePriceInput(priceText), [priceText]);
  const normalizedEan = useMemo(() => normalizeGtin(eanText.trim()), [eanText]);
  const eanState = !eanText.trim()
    ? 'empty'
    : isValidGtin(normalizedEan)
      ? 'valid'
      : 'invalid';

  const priceDirty = parsedPrice !== savedPrice;
  const eanDirty = normalizedEan !== savedEan;
  const filledInputs = Object.entries(paramInputs).filter(([, v]) => v.trim()).map(([id, value]) => ({ id, value }));
  const parsedPurchase = parsePriceInput(purchaseText);
  const contentDirty = content !== savedContent;
  const categoryDirty = !!category?.confirmed && (category.id !== savedCategory?.id || !savedCategory.confirmed);
  const fieldsDirty = priceDirty || eanDirty || filledInputs.length > 0 || contentDirty || categoryDirty || parsedPurchase != null;

  const contentIssues = content ? validateOfferContent(content, { brand: draft.facts.brand }) : [];
  // Przy samych uwagach do tytułu wystarczy jedno pole; pełny edytor tylko przy braku lub błędach opisu.
  const titleOnly = !!draft.content && validateOfferContent(draft.content, { brand: draft.facts.brand }).every((i) => i.field === 'title');

  const eanDef = defs ? findEanParam(defs) : undefined;
  const baseParams = enforceFixedParameters(defs ?? [], params);
  const paramFields = defs ? fieldsToFill(defs, baseParams, draft.lastError).filter((d) => d.id !== eanDef?.id) : [];
  const { parameters: typedParams, errors: paramErrors } = applyParamInputs(baseParams, defs ?? [], filledInputs);
  const paramsInvalid = Object.keys(paramErrors).length > 0;
  // Braki po zapisie tego, co jest wpisane w karcie (EAN uzupełnia też Model i Kod producenta).
  const withEan = defs && eanDirty ? applyEanToParameters(typedParams, defs, normalizedEan) : null;
  const missingParams = defs ? blockingMissing(defs, withEan?.ok ? withEan.parameters : typedParams).map((d) => d.name).join(', ') : null;

  async function saveQuickFields(): Promise<{
    ok: boolean;
    updatedAt: string;
    price: number | null;
    blocker?: string | null;
    status?: string;
  }> {
    if (eanState === 'invalid') {
      toast.error('Nieprawidłowy kod EAN/GTIN (wymagane 8, 12, 13 lub 14 cyfr z poprawną cyfrą kontrolną).');
      return { ok: false, updatedAt, price: savedPrice };
    }
    if (priceText.trim() && parsedPrice == null) {
      toast.error('Podaj poprawną, dodatnią cenę w PLN.');
      return { ok: false, updatedAt, price: savedPrice };
    }
    if (purchaseText.trim() && parsedPurchase == null) {
      toast.error('Podaj poprawny, dodatni koszt zakupu w PLN.');
      return { ok: false, updatedAt, price: savedPrice };
    }
    if (paramsInvalid) {
      toast.error('Popraw zaznaczone parametry.');
      return { ok: false, updatedAt, price: savedPrice };
    }
    setSavingFields(true);
    try {
      const res = await setDraftQuickFields({
        draftId: draft.id,
        ...(eanDirty ? { ean: normalizedEan } : {}),
        ...(priceDirty ? { priceGross: parsedPrice } : {}),
        ...(filledInputs.length ? { parameters: filledInputs } : {}),
        ...(parsedPurchase != null ? { purchaseGross: parsedPurchase } : {}),
        ...(contentDirty && content ? { content } : {}),
        ...(categoryDirty && category ? { category: { id: category.id, name: category.name, path: category.path } } : {}),
      });
      if (!res.ok) {
        toast.error(res.error);
        return { ok: false, updatedAt, price: savedPrice };
      }
      setLocalUpdatedAt(res.updatedAt);
      setSavedPrice(res.priceGross);
      if (res.priceGross != null) {
        setPriceText(res.priceGross.toFixed(2).replace('.', ','));
      }
      setSavedEan(res.ean);
      setEanText(res.ean);
      setParams(res.parameters);
      setParamInputs({});
      setSavedContent(content);
      if (categoryDirty) setSavedCategory(category);
      if (parsedPurchase != null) { setSavedPurchase(parsedPurchase); setPurchaseText(''); }
      if (eanDirty) checkCatalog(res.ean);
      setMargin({
        marginPct: res.marginPct,
        meetsThreshold: res.meetsThreshold,
        requiredMarginPct: res.requiredMarginPct,
      });
      toast.success('Zapisano zmiany');
      onChanged();
      if (res.status !== draft.status) onFixed();
      return { ok: true, updatedAt: res.updatedAt, price: res.priceGross, blocker: res.blocker, status: res.status };
    } finally {
      setSavingFields(false);
    }
  }

  const usedUrls = useMemo(
    () => new Set(imgState.images.map((i) => i.source_url).filter((u): u is string => Boolean(u))),
    [imgState.images],
  );
  const extraGallery = useMemo(
    () => draft.amazonGallery.filter((u) => !usedUrls.has(u)),
    [draft.amazonGallery, usedUrls],
  );

  const isReviewed = imgState.loading
    ? draft.reviewed
    : imgState.images.length > 0 && !!imgState.review;

  const contentMissing = content ? contentIssues.map((i) => i.message) : draft.hasContent || savedContent ? [] : ['tytuł', 'opis'];
  const calcOnSave = fieldsDirty && !!category?.confirmed && parsedPrice != null && (parsedPurchase ?? savedPurchase) != null;
  const remainingMissing = (() => {
    const rest = draft.missing.filter((m) => {
      if (m === 'tytuł' || m === 'opis' || m.startsWith('treść: ')) return false;
      if ((m === 'kategoria' || m === 'zatwierdzenie kategorii') && category?.confirmed) return false;
      if (m === 'koszt zakupu' && (parsedPurchase ?? savedPurchase) != null) return false;
      if (missingParams != null && m.startsWith('parametry: ')) return false;
      if ((m === 'zdjęcia' || m === 'przegląd zdjęć') && isReviewed) return false;
      if (m === 'cena' && parsedPrice != null) return false;
      if (eanDirty && eanState === 'valid' && filledByEan(m)) return false;
      if (m === 'kalkulacja z prowizją' && margin.marginPct != null) return false;
      return true;
    }).map((m) => (m === 'kalkulacja z prowizją' && calcOnSave ? 'zapis zmian (przeliczy marżę)' : m));
    return [...contentMissing, ...rest, ...(missingParams ? [`parametry: ${missingParams}`] : [])];
  })();

  // Poprawiony szkic z błędem lub zwrotem (np. nowy EAN) akceptuje się od razu: przycisk najpierw zapisuje zmiany, a zapis przekazuje go do decyzji.
  const canApprove =
    (draft.status === 'PENDING_APPROVAL' || (editable && fieldsDirty)) &&
    isReviewed &&
    parsedPrice != null &&
    margin.marginPct != null &&
    remainingMissing.length === 0 &&
    eanState !== 'invalid' &&
    !paramsInvalid &&
    !savingFields &&
    !imgBusy;

  async function handleApproveClick() {
    let latestUpdatedAt = updatedAt;
    let latestPrice = savedPrice;
    if (fieldsDirty) {
      const saved = await saveQuickFields();
      if (!saved.ok || saved.price == null) return;
      if (saved.blocker) { toast.error(saved.blocker); return; }
      if (saved.status !== 'PENDING_APPROVAL') { toast.error('Zapisano zmiany, ale szkic nie jest jeszcze gotowy do akceptacji.'); return; }
      latestUpdatedAt = saved.updatedAt;
      latestPrice = saved.price;
    }
    if (latestPrice == null) return;
    onApprove({ id: draft.id, updatedAt: latestUpdatedAt, price: latestPrice });
  }

  return (
    <div className="mt-3 space-y-4 rounded-lg border bg-muted/30 p-3">
      {/* Krok 1: Zdjęcia */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">1. Zdjęcia</span>
            <Pill tone={isReviewed ? 'ok' : 'warn'}>
              {imgState.loading ? `${draft.imageCount} zdj.` : `${imgState.images.length} zdj. · ${isReviewed ? 'zatwierdzone' : 'do zatwierdzenia'}`}
            </Pill>
          </div>
          {editable && (
            <div className="flex flex-wrap items-center gap-1.5">
              {imgState.images.length > 1 && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={!!imgBusy}
                  onClick={() => setPicked(pickedCount === imgState.images.length ? new Set() : new Set(imgState.images.map((x) => x.id)))}
                >
                  {pickedCount === imgState.images.length ? 'Odznacz wszystkie' : 'Zaznacz wszystkie'}
                </Button>
              )}
              {pickedCount > 0 && (
                <Button type="button" size="sm" variant="outline" className="text-bad" disabled={!!imgBusy} onClick={deletePicked}>
                  {imgBusy === 'delete' ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <Trash2 className="mr-1 size-3.5" />}
                  Usuń zaznaczone ({pickedCount})
                </Button>
              )}
              {extraGallery.length > 0 && imgState.images.length < MAX_IMAGES && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!!imgBusy}
                  onClick={() => setShowGallery((v) => !v)}
                >
                  <Plus className="mr-1 size-3.5" />
                  {showGallery ? 'Ukryj galerię Amazon' : `Dodaj z Amazon (${extraGallery.length})`}
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant={isReviewed ? 'outline' : 'default'}
                disabled={!!imgBusy || imgState.loading || imgState.images.length === 0}
                onClick={handleConfirmImages}
              >
                {imgBusy === 'review' ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <Check className="mr-1 size-3.5" />}
                {pickedCount > 0 && pickedCount < imgState.images.length ? `1. Zatwierdź tylko zaznaczone (${pickedCount})` : '1. Zatwierdź zdjęcia'}
              </Button>
            </div>
          )}
        </div>

        {imgState.loading ? (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" /> Wczytywanie miniatur…
          </p>
        ) : imgState.images.length === 0 ? (
          <p className="text-xs text-warn">Brak wgranych zdjęć — dodaj z galerii Amazon poniżej albo otwórz pełny kreator.</p>
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 md:grid-cols-6">
            {imgState.images.map((img, n) => (
              <div
                key={img.id}
                className={`flex flex-col gap-1 rounded-md border bg-background p-1.5 ${editable ? 'cursor-grab' : ''} ${dragFrom != null && dragFrom !== n ? 'border-dashed' : ''}`}
                draggable={editable && !imgBusy}
                onDragStart={() => setDragFrom(n)}
                onDragEnd={() => setDragFrom(null)}
                onDragOver={(e) => { if (dragFrom != null) e.preventDefault(); }}
                onDrop={(e) => { e.preventDefault(); if (dragFrom != null) moveImage(dragFrom, n); setDragFrom(null); }}
              >
                <div className="relative aspect-square overflow-hidden rounded bg-muted">
                  {/* eslint-disable-next-line @next/next/no-img-element -- podpisany krótkotrwały URL z prywatnego magazynu */}
                  {img.url ? <img src={img.url} alt={`Zdjęcie ${n + 1}`} draggable={false} className="size-full object-contain" /> : null}
                  {editable && (
                    <Checkbox
                      className="absolute top-1 right-1 size-6 border-2 border-neutral-700 bg-white shadow-md data-checked:border-white dark:bg-white"
                      aria-label={`Zaznacz zdjęcie ${n + 1}`}
                      checked={picked.has(img.id)}
                      disabled={!!imgBusy}
                      onCheckedChange={(on) => setPicked((prev) => { const next = new Set(prev); if (on) next.add(img.id); else next.delete(img.id); return next; })}
                    />
                  )}
                  {n === 0 && (
                    <span className="absolute top-1 left-1 rounded bg-primary px-1.5 py-0.5 text-[10px] font-medium text-primary-foreground">
                      Główne
                    </span>
                  )}
                </div>
                {editable && (
                  <div className="flex items-center justify-between gap-0.5">
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label="Ustaw jako główne"
                      title="Ustaw jako główne"
                      disabled={!!imgBusy || n === 0}
                      onClick={() => moveImage(n, 0)}
                    >
                      <Star className="size-3.5" />
                    </Button>
                    <Button type="button" size="icon-xs" variant="ghost" aria-label="Przesuń w lewo" title="Przesuń w lewo"
                      disabled={!!imgBusy || n === 0} onClick={() => moveImage(n, n - 1)}>
                      <ArrowLeft className="size-3.5" />
                    </Button>
                    <Button type="button" size="icon-xs" variant="ghost" aria-label="Przesuń w prawo" title="Przesuń w prawo"
                      disabled={!!imgBusy || n === imgState.images.length - 1} onClick={() => moveImage(n, n + 1)}>
                      <ArrowRight className="size-3.5" />
                    </Button>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label="Edytuj zdjęcie"
                      title="Edytuj (gumka / rozjaśnienie)"
                      disabled={!!imgBusy || !img.url}
                      onClick={() => setEditing({ img, n })}
                    >
                      <Pencil className="size-3.5" />
                    </Button>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label="Usuń zdjęcie"
                      title="Usuń zdjęcie"
                      disabled={!!imgBusy}
                      onClick={() => runImageOp('delete', () => api(`/api/drafts/${draft.id}/images?image=${img.id}`, { method: 'DELETE' }))}
                    >
                      <Trash2 className="size-3.5 text-bad" />
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {editable && showGallery && extraGallery.length > 0 && (
          <div className="space-y-1 rounded-md border bg-background p-2">
            <p className="text-xs text-muted-foreground">Kliknij zdjęcie z Amazon, aby dodać je do szkicu (maks. {MAX_IMAGES}):</p>
            <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-8">
              {extraGallery.map((src) => (
                <button
                  key={src}
                  type="button"
                  disabled={!!imgBusy || imgState.images.length >= MAX_IMAGES}
                  className="aspect-square overflow-hidden rounded border bg-muted hover:border-primary disabled:opacity-40"
                  onClick={() => runImageOp('add', () => api(`/api/drafts/${draft.id}/images`, { json: { sourceUrl: src } }))}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- podgląd z serwerów Amazon */}
                  <img src={amazonThumb(src)} alt="" className="size-full object-contain" loading="lazy" referrerPolicy="no-referrer" />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Tytuł i opis, kategoria: tylko gdy szkic ich nie ma albo łamią zasady oferty */}
      {editable && titleOnly && content && (
        <div className="space-y-1.5 border-t pt-3">
          <div className="flex items-baseline justify-between">
            <Label htmlFor={`qr-title-${draft.id}`} className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Tytuł do poprawy</Label>
            <span className={`text-xs ${[...content.title].length > 75 ? 'text-bad' : 'text-muted-foreground'}`}>{[...content.title].length}/75</span>
          </div>
          <Input id={`qr-title-${draft.id}`} value={content.title} disabled={savingFields}
            onChange={(e) => setContent({ ...content, title: e.target.value.toLocaleUpperCase('pl') })} />
          {contentIssues.map((i) => <p key={i.message} className="text-xs text-bad">{i.message}</p>)}
          {unverifiedNumbers(content, draft.facts).map((i) => <p key={`g${i.field}${i.message}`} role="status" className="text-xs text-warn">{i.message}</p>)}
          {hasForbiddenTitleWord(content.title) && (
            <Button type="button" size="xs" variant="outline" onClick={() => setContent({ ...content, title: withoutForbiddenWords(content.title) })}>Popraw tytuł</Button>
          )}
        </div>
      )}
      {editable && !titleOnly && (!draft.hasContent || draft.content) && (
        <SectionEditor {...ai} heading="Tytuł i opis" facts={draft.facts} draftId={draft.id} content={content} onChange={setContent} editable={!savingFields} />
      )}
      {editable && !draft.category?.confirmed && (
        <CategoryPicker heading="Kategoria Allegro" accountId={draft.accountId} draftId={draft.id} title={content?.title || draft.title || draft.facts.title || ''}
          facts={draft.facts} value={category} onChange={(c) => { setCategory(c); setParamInputs({}); }} editable={!savingFields} />
      )}

      {/* Krok 2 (Cena) i Krok 3 (EAN) */}
      <div className="grid gap-3 border-t pt-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <Label htmlFor={`qr-price-${draft.id}`} className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              2. Cena sprzedaży (PLN)
            </Label>
            <span className="text-xs text-muted-foreground">
              Zakup Amazon: {savedPurchase != null ? <b>{formatPLN(savedPurchase)}</b> : <span className="text-warn">brak (PLN)</span>}
            </span>
          </div>
          {editable && savedPurchase == null && (
            <Input aria-label="Koszt zakupu (PLN)" inputMode="decimal" value={purchaseText} disabled={savingFields}
              placeholder="Koszt zakupu w PLN, np. 45,90" onChange={(e) => setPurchaseText(e.target.value)} />
          )}
          <div className="flex items-center gap-2">
            <Input
              id={`qr-price-${draft.id}`}
              inputMode="decimal"
              value={priceText}
              disabled={!editable || savingFields}
              placeholder="np. 89,99"
              onChange={(e) => setPriceText(e.target.value)}
            />
            {margin.marginPct != null && (
              <Pill tone={margin.meetsThreshold ? 'ok' : 'bad'}>
                Marża {formatPct(margin.marginPct)}
              </Pill>
            )}
          </div>
          {margin.meetsThreshold === false && margin.requiredMarginPct != null && (
            <p className="text-xs text-bad">Poniżej progu {margin.requiredMarginPct}% lub min. 10 zł zarobku.</p>
          )}
        </div>

        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <Label htmlFor={`qr-ean-${draft.id}`} className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              3. EAN (GTIN)
            </Label>
            {eanState === 'valid' && <Pill tone="ok">Poprawny ({normalizedEan.length} cyfr)</Pill>}
            {eanState === 'invalid' && <Pill tone="bad">Błędna cyfra kontrolna / długość</Pill>}
            {eanState === 'empty' && <Pill tone="neutral">Brak EAN</Pill>}
          </div>
          <Input
            id={`qr-ean-${draft.id}`}
            inputMode="numeric"
            value={eanText}
            disabled={!editable || savingFields}
            placeholder="8, 12, 13 lub 14 cyfr"
            onChange={(e) => setEanText(e.target.value)}
          />
          {catalog?.ok && catalog.products.length > 0 && !eanDirty && (
            <div role="alert" className={`rounded-md border p-2 text-xs ${catalog.conflict ? 'border-bad/30 bg-bad-soft text-bad' : 'border-warn/30 bg-warn-soft text-warn'}`}>
              <p className="font-medium">{catalog.conflict ? 'Ten EAN należy w katalogu Allegro do innego produktu:' : 'W katalogu Allegro jest już produkt z tym EAN:'}</p>
              <ul className="mt-0.5 list-disc pl-4">
                {catalog.products.slice(0, 3).map((p) => <li key={p.id}>{p.name}{p.category && <> ({p.category})</>}</li>)}
              </ul>
              <p className="mt-0.5">{catalog.conflict
                ? 'Wpisz EAN swojego produktu. Kategoria szkicu zostaje bez zmian, bo wynika z tytułu i opisu. Z tym kodem Allegro nie przyjmie oferty.'
                : 'Jeśli to ten sam produkt, Allegro może połączyć z nim ofertę. Jeśli inny, wpisz właściwy EAN.'}</p>
            </div>
          )}
          {catalog?.ok && catalog.products.length === 0 && !eanDirty && savedEan && <Pill tone="ok">Wolny w katalogu Allegro</Pill>}
          {catalog && !catalog.ok && <p className="text-xs text-muted-foreground">Nie udało się sprawdzić EAN w Allegro: {catalog.error}</p>}
        </div>
      </div>

      {/* Krok 4: brakujące parametry */}
      {defsError && (
        <p role="alert" className="border-t pt-3 text-xs text-bad">
          {defsError} <Button type="button" size="xs" variant="link" onClick={loadDefs}>Ponów</Button>
        </p>
      )}
      {editable && paramFields.length > 0 && (
        <div className="space-y-2 border-t pt-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">4. Brakujące parametry</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {paramFields.map((d) => {
              const id = `qr-param-${draft.id}-${d.id}`;
              const field = {
                id,
                value: paramInputs[d.id] ?? '',
                disabled: savingFields,
                'aria-invalid': !!paramErrors[d.id],
                onChange: (e: { target: { value: string } }) => { const { value } = e.target; setParamInputs((cur) => ({ ...cur, [d.id]: value })); },
              };
              return (
                <div key={d.id} className="space-y-1.5">
                  <Label htmlFor={id} className="text-xs">{d.name}{d.unit && ` (${d.unit})`}{!!d.displayedIf && <span className="text-muted-foreground"> (jeśli dotyczy)</span>}</Label>
                  {d.type === 'dictionary' ? (
                    <select {...field} className="h-8 w-full rounded-lg border border-input bg-background px-2 text-sm">
                      <option value="">— wybierz —</option>
                      {(d.dictionary ?? []).map((o) => <option key={o.id} value={o.id}>{o.value}</option>)}
                    </select>
                  ) : (
                    <Input {...field} inputMode={d.type === 'string' ? undefined : 'decimal'}
                      placeholder={!savedEan && /^(model|kod producenta)$/i.test(d.name.trim()) ? 'puste = wpisze się EAN' : undefined} />
                  )}
                  {paramErrors[d.id] && <p className="text-xs text-bad">{paramErrors[d.id]}</p>}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Pasek akcji: Zapisz zmiany + Final CTA */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <div className="text-xs text-muted-foreground">
          {remainingMissing.length > 0 ? (
            <span className="text-warn">Do uzupełnienia: {remainingMissing.join(', ')}</span>
          ) : draft.status !== 'PENDING_APPROVAL' ? (
            <span>Komplet danych. Przekaż szkic do decyzji, aby go zaakceptować.</span>
          ) : (
            <span className="text-ok">Gotowe do akceptacji (od razu wystawi ofertę w Allegro).</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {editable && (fieldsDirty || (draft.status === 'DRAFT' && remainingMissing.length === 0)) && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={savingFields || eanState === 'invalid' || paramsInvalid}
              onClick={() => void saveQuickFields()}
            >
              {savingFields && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
              {fieldsDirty ? 'Zapisz zmiany' : 'Przekaż do decyzji'}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            disabled={!canApprove}
            onClick={() => void handleApproveClick()}
          >
            {savingFields && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
            Akceptuj i utwórz w Allegro
          </Button>
        </div>
      </div>

      {editing?.img.url && (
        <ImageEditor
          open
          onOpenChange={(o) => { if (!o) setEditing(null); }}
          title={editing.n === 0 ? 'zdjęcie główne' : `zdjęcie ${editing.n + 1}`}
          url={editing.img.url}
          originalUrl={editing.img.originalUrl}
          onSave={async (jpeg) => {
            const fd = new FormData();
            fd.append('file', jpeg, 'edycja.jpg');
            fd.append('replace', editing.img.id);
            try {
              await api(`/api/drafts/${draft.id}/images`, { method: 'POST', body: fd });
            } catch (e) {
              throw new Error(errorText(e, 'Nie udało się zapisać zdjęcia'));
            }
            await reloadImages();
            onChanged();
            toast.success('Zapisano edytowane zdjęcie — zatwierdź ponownie zdjęcia');
          }}
        />
      )}
    </div>
  );
}
