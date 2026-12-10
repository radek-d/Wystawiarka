'use client';
// Zdjęcia szkicu: galeria z Amazon do wyboru, upload z dysku, kolejność, zdjęcie główne, obrót, usuwanie
// i ręczne potwierdzenie przeglądu (każda zmiana zestawu cofa potwierdzenie).
import { useCallback, useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, RotateCw, Star, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Missing, Pill } from '@/components/common';
import { api, ApiError } from '@/lib/clientApi';
import { confirmImages, draftImages } from '@/app/(app)/lister/actions';

type Img = { id: string; position: number; url: string | null; source: string; source_url: string | null };
type State = { images: Img[]; review: { at: string; by: string | null } | null };

export function ImageWorkbench({ draftId, ensureDraft, gallery, editable }: {
  draftId: string | null; ensureDraft: () => Promise<string | null>; gallery: string[]; editable: boolean;
}) {
  const [state, setState] = useState<State>({ images: [], review: null });
  const [busy, setBusy] = useState<string | null>(null);

  const reload = useCallback(async (id = draftId) => {
    if (!id) return;
    const r = await draftImages(id);
    setState({ images: r.images, review: r.review });
  }, [draftId]);
  useEffect(() => {
    if (draftId) draftImages(draftId).then((r) => setState({ images: r.images, review: r.review }));
  }, [draftId]);

  async function run(label: string, fn: (id: string) => Promise<unknown>) {
    setBusy(label);
    try {
      const id = await ensureDraft();
      if (!id) return;
      await fn(id);
      await reload(id);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Operacja na zdjęciach nie powiodła się');
    } finally {
      setBusy(null);
    }
  }

  const used = new Set(state.images.map((i) => i.source_url).filter(Boolean));
  const order = (ids: string[]) => run('order', (id) => api(`/api/drafts/${id}/images`, { method: 'PATCH', json: { order: ids } }));
  const move = (from: number, to: number) => {
    const ids = state.images.map((i) => i.id);
    const [x] = ids.splice(from, 1);
    ids.splice(to, 0, x);
    return order(ids);
  };

  return (
    <section className="space-y-3 rounded-xl border bg-background p-4" aria-labelledby="img-h">
      <div className="flex items-center justify-between gap-2">
        <h2 id="img-h" className="font-medium">Zdjęcia oferty</h2>
        {state.review ? <Pill tone="ok">Przejrzane</Pill> : <Pill tone="warn">Wymaga przeglądu</Pill>}
      </div>

      {state.images.length === 0 && <Missing>co najmniej jedno zdjęcie dodane ręcznie</Missing>}
      <ol className="space-y-2">
        {state.images.map((img, n) => (
          <li key={img.id} className="flex items-center gap-2 rounded-lg border p-1.5">
            {/* eslint-disable-next-line @next/next/no-img-element -- podpisany, krótkotrwały adres z prywatnego magazynu */}
            {img.url ? <img src={img.url} alt={`Zdjęcie ${n + 1}`} className="size-16 rounded object-contain bg-muted" /> : <div className="size-16 rounded bg-muted" />}
            <div className="min-w-0 flex-1 text-xs">
              <p className="font-medium">{n === 0 ? 'Zdjęcie główne' : `Zdjęcie ${n + 1}`}</p>
              <p className="text-muted-foreground">{img.source === 'upload' ? 'Z dysku' : 'Z Amazon'}{n < 4 && ` · opis, wiersz ${n + 1}`}</p>
            </div>
            {editable && (
              <div className="flex flex-col gap-0.5">
                <div className="flex gap-0.5">
                  <Button size="icon-xs" variant="ghost" aria-label="Ustaw jako główne" disabled={!!busy || n === 0} onClick={() => move(n, 0)}><Star /></Button>
                  <Button size="icon-xs" variant="ghost" aria-label="Przesuń wyżej" disabled={!!busy || n === 0} onClick={() => move(n, n - 1)}><ArrowUp /></Button>
                  <Button size="icon-xs" variant="ghost" aria-label="Przesuń niżej" disabled={!!busy || n === state.images.length - 1} onClick={() => move(n, n + 1)}><ArrowDown /></Button>
                </div>
                <div className="flex gap-0.5">
                  <Button size="icon-xs" variant="ghost" aria-label="Obróć o 90°" disabled={!!busy}
                    onClick={() => run('rotate', (id) => api(`/api/drafts/${id}/images`, { method: 'PATCH', json: { rotate: img.id, degrees: 90 } }))}><RotateCw /></Button>
                  <Button size="icon-xs" variant="ghost" aria-label="Usuń zdjęcie" disabled={!!busy}
                    onClick={() => run('delete', (id) => api(`/api/drafts/${id}/images?image=${img.id}`, { method: 'DELETE' }))}><Trash2 /></Button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ol>

      {editable && (
        <>
          <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed p-3 text-sm hover:bg-muted focus-within:ring-3 focus-within:ring-ring/50">
            <Upload className="size-4" /> {busy === 'upload' ? 'Wysyłanie…' : 'Dodaj z dysku'}
            <input type="file" accept="image/jpeg,image/png,image/webp,image/avif" multiple className="sr-only" disabled={!!busy}
              onChange={(e) => {
                const files = [...(e.target.files ?? [])];
                e.target.value = '';
                run('upload', async (id) => {
                  for (const f of files) {
                    const fd = new FormData();
                    fd.append('file', f);
                    await api(`/api/drafts/${id}/images`, { method: 'POST', body: fd });
                  }
                });
              }} />
          </label>

          {gallery.length > 0 && (
            <div>
              <p className="mb-1 text-xs text-muted-foreground">Galeria z Amazon — kliknij, aby dodać do oferty</p>
              <div className="grid grid-cols-4 gap-1.5">
                {gallery.map((src) => (
                  <button key={src} type="button" disabled={!!busy || used.has(src)} aria-label={used.has(src) ? 'Zdjęcie już dodane' : 'Dodaj zdjęcie z galerii'}
                    className="relative aspect-square overflow-hidden rounded border bg-muted disabled:opacity-40 focus-visible:ring-3 focus-visible:ring-ring/50"
                    onClick={() => run('add', (id) => api(`/api/drafts/${id}/images`, { json: { sourceUrl: src } }))}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- podgląd z serwera Amazon */}
                    <img src={src} alt="" className="size-full object-contain" loading="lazy" referrerPolicy="no-referrer" />
                  </button>
                ))}
              </div>
            </div>
          )}

          <Button className="w-full" variant={state.review ? 'outline' : 'default'} disabled={!!busy || !draftId || state.images.length === 0}
            onClick={async () => {
              if (!draftId) return;
              setBusy('review');
              const r = await confirmImages(draftId);
              setBusy(null);
              if (!r.ok) toast.error(r.error ?? 'Nie udało się potwierdzić przeglądu');
              else { toast.success('Potwierdzono przegląd zdjęć'); reload(); }
            }}>
            {state.review ? 'Potwierdź ponownie' : 'Potwierdzam przegląd zdjęć'}
          </Button>
        </>
      )}
      {state.review && (
        <p className="text-xs text-muted-foreground">
          Przegląd: {state.review.by || 'użytkownik'}, {new Date(state.review.at).toLocaleString('pl-PL')}. Każda zmiana zdjęć wymaga ponownego potwierdzenia.
        </p>
      )}
    </section>
  );
}
