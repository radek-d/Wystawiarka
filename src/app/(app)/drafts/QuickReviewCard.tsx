'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { Check, Loader2, Pencil, Plus, Star, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Pill } from '@/components/common';
import { api, ApiError } from '@/lib/clientApi';
import { isValidGtin, normalizeGtin } from '@/lib/allegroParams';
import { formatPct, formatPLN } from '@/lib/pricingCalculator';
import { confirmImages, draftImages } from '@/app/(app)/lister/actions';
import { eanInCatalog, setDraftQuickFields } from './actions';
import { amazonThumb } from '@/lib/safeUrl';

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
  onApprove,
  onChanged,
  onFixed,
}: {
  draft: QuickReviewDraft;
  onApprove: (fresh: { id: string; updatedAt: string; price: number }) => void;
  onChanged: () => void;
  /** Zapis szkicu po błędzie lub zwrocie: serwer przestawił go na „Do decyzji”. */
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

  const reloadImages = useCallback(async () => {
    const r = await draftImages(draft.id);
    setImgState({
      loading: false,
      images: r.images,
      version: r.imageSetVersion,
      review: r.review,
    });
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
    setImgBusy('review');
    try {
      const r = await confirmImages(draft.id, imgState.version);
      if (r.ok) {
        toast.success('Potwierdzono przegląd zdjęć');
        await reloadImages();
        onChanged();
      } else {
        toast.error(r.error ?? 'Nie udało się potwierdzić przeglądu zdjęć');
        if (r.code === 'STALE') await reloadImages();
      }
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
  const fieldsDirty = priceDirty || eanDirty;

  async function saveQuickFields(): Promise<{
    ok: boolean;
    updatedAt: string;
    price: number | null;
    blocker?: string | null;
  }> {
    if (eanState === 'invalid') {
      toast.error('Nieprawidłowy kod EAN/GTIN (wymagane 8, 12, 13 lub 14 cyfr z poprawną cyfrą kontrolną).');
      return { ok: false, updatedAt, price: savedPrice };
    }
    if (priceText.trim() && parsedPrice == null) {
      toast.error('Podaj poprawną, dodatnią cenę w PLN.');
      return { ok: false, updatedAt, price: savedPrice };
    }
    setSavingFields(true);
    try {
      const res = await setDraftQuickFields({
        draftId: draft.id,
        ...(eanDirty ? { ean: normalizedEan } : {}),
        ...(priceDirty ? { priceGross: parsedPrice } : {}),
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
      if (eanDirty) checkCatalog(res.ean);
      setMargin({
        marginPct: res.marginPct,
        meetsThreshold: res.meetsThreshold,
        requiredMarginPct: res.requiredMarginPct,
      });
      toast.success('Zapisano cenę i EAN');
      onChanged();
      if (draft.status === 'ERROR' || draft.status === 'NEEDS_FIX') onFixed();
      return { ok: true, updatedAt: res.updatedAt, price: res.priceGross, blocker: res.blocker };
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

  const remainingMissing = useMemo(() => {
    return draft.missing.filter((m) => {
      if ((m === 'zdjęcia' || m === 'przegląd zdjęć') && isReviewed) return false;
      if (m === 'cena' && parsedPrice != null) return false;
      if (eanDirty && eanState === 'valid' && filledByEan(m)) return false;
      if (m === 'kalkulacja z prowizją' && margin.marginPct != null) return false;
      return true;
    });
  }, [draft.missing, isReviewed, parsedPrice, margin.marginPct, eanDirty, eanState]);

  const canApprove =
    draft.status === 'PENDING_APPROVAL' &&
    isReviewed &&
    parsedPrice != null &&
    margin.marginPct != null &&
    remainingMissing.length === 0 &&
    eanState !== 'invalid' &&
    !savingFields &&
    !imgBusy;

  async function handleApproveClick() {
    let latestUpdatedAt = updatedAt;
    let latestPrice = savedPrice;
    if (fieldsDirty) {
      const saved = await saveQuickFields();
      if (!saved.ok || saved.price == null) return;
      if (saved.blocker) { toast.error(saved.blocker); return; }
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
                1. Zatwierdź zdjęcia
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
              <div key={img.id} className="flex flex-col gap-1 rounded-md border bg-background p-1.5">
                <div className="relative aspect-square overflow-hidden rounded bg-muted">
                  {/* eslint-disable-next-line @next/next/no-img-element -- podpisany krótkotrwały URL z prywatnego magazynu */}
                  {img.url ? <img src={img.url} alt={`Zdjęcie ${n + 1}`} className="size-full object-contain" /> : null}
                  {editable && (
                    <Checkbox
                      className="absolute top-1 right-1 bg-background"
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
                      onClick={() => {
                        const ids = imgState.images.map((x) => x.id);
                        const [picked] = ids.splice(n, 1);
                        ids.unshift(picked);
                        void runImageOp('order', () => api(`/api/drafts/${draft.id}/images`, { method: 'PATCH', json: { order: ids } }));
                      }}
                    >
                      <Star className="size-3.5" />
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

      {/* Krok 2 (Cena) i Krok 3 (EAN) */}
      <div className="grid gap-3 border-t pt-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <Label htmlFor={`qr-price-${draft.id}`} className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              2. Cena sprzedaży (PLN)
            </Label>
            <span className="text-xs text-muted-foreground">
              Zakup Amazon: {draft.purchaseGross != null ? <b>{formatPLN(draft.purchaseGross)}</b> : <span className="text-warn">brak (PLN)</span>}
            </span>
          </div>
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

      {/* Pasek akcji: Zapisz cenę / EAN + Final CTA */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <div className="text-xs text-muted-foreground">
          {remainingMissing.length > 0 ? (
            <span className="text-warn">Do uzupełnienia: {remainingMissing.join(', ')}</span>
          ) : draft.status !== 'PENDING_APPROVAL' ? (
            <span>Status roboczy — zapisz w kreatorze, aby przesłać do decyzji.</span>
          ) : (
            <span className="text-ok">Gotowe do akceptacji (utworzy nieaktywną ofertę w Allegro).</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {editable && fieldsDirty && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={savingFields || eanState === 'invalid'}
              onClick={() => void saveQuickFields()}
            >
              {savingFields && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
              Zapisz cenę / EAN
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
