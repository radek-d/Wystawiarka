'use client';
// Zdjęcia szkicu: galeria z Amazon do wyboru, upload z dysku, kolejność, zdjęcie główne, obrót, usuwanie
// i ręczne potwierdzenie przeglądu (każda zmiana zestawu cofa potwierdzenie).
import { useCallback, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { ArrowDown, ArrowUp, Pencil, RotateCw, Star, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Missing, Pill } from '@/components/common';
import { api, ApiError } from '@/lib/clientApi';
import { confirmImages, draftImages } from '@/app/(app)/lister/actions';
import { amazonThumb } from '@/lib/safeUrl';

const ImageEditor = dynamic(() => import('./ImageEditor').then((m) => m.ImageEditor), { ssr: false });

type Img = { id: string; position: number; url: string | null; originalUrl: string | null; source: string; source_url: string | null };
type State = { images: Img[]; version: number; review: { at: string; by: string | null } | null };

const UPLOAD_SOFT_LIMIT = 3.5 * 1024 * 1024;
const MAX_SIDE = 2560;

/** Duży plik zmniejszamy w przeglądarce (dłuższy bok ≤ 2560 px, JPEG), bo Vercel odrzuca żądania powyżej ~4,5 MB. */
async function fitForUpload(file: Blob): Promise<Blob> {
  if (file.size <= UPLOAD_SOFT_LIMIT) return file;
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) return file; // przeglądarka nie odczyta formatu — serwer zwróci czytelny błąd
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return new Promise((ok) => c.toBlob((b) => ok(b ?? file), 'image/jpeg', 0.92));
}

/** Komunikat błędu uploadu; 413 bez JSON pochodzi z platformy (limit treści żądania). */
function errorText(e: unknown, fallback: string) {
  if (!(e instanceof ApiError)) return fallback;
  return e.status === 413 && e.code !== 'TOO_LARGE' ? 'Plik jest za duży (limit 4 MB)' : e.message;
}

export function ImageWorkbench({ draftId, ensureDraft, gallery, editable }: {
  draftId: string | null; ensureDraft: () => Promise<string | null>; gallery: string[]; editable: boolean;
}) {
  const [state, setState] = useState<State>({ images: [], version: 0, review: null });
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ img: Img; n: number } | null>(null);

  const reload = useCallback(async (id = draftId) => {
    if (!id) return;
    const r = await draftImages(id);
    setState({ images: r.images, version: r.imageSetVersion, review: r.review });
  }, [draftId]);
  useEffect(() => {
    if (!draftId) return;
    let stale = false;
    draftImages(draftId).then((r) => {
      if (!stale) setState({ images: r.images, version: r.imageSetVersion, review: r.review });
    });
    return () => { stale = true; };
  }, [draftId]);

  async function run(label: string, fn: (id: string) => Promise<unknown>) {
    setBusy(label);
    try {
      const id = await ensureDraft();
      if (!id) return;
      await fn(id);
      await reload(id);
    } catch (e) {
      toast.error(errorText(e, 'Operacja na zdjęciach nie powiodła się'));
    } finally {
      setBusy(null);
    }
  }

  const [dragFrom, setDragFrom] = useState<number | null>(null);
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
          <li
            key={img.id}
            className={`flex items-center gap-2 rounded-lg border p-1.5 ${editable ? 'cursor-grab' : ''} ${dragFrom != null && dragFrom !== n ? 'border-dashed' : ''}`}
            draggable={editable && !busy}
            onDragStart={() => setDragFrom(n)}
            onDragEnd={() => setDragFrom(null)}
            onDragOver={(e) => { if (dragFrom != null) e.preventDefault(); }}
            onDrop={(e) => { e.preventDefault(); if (dragFrom != null && dragFrom !== n) void move(dragFrom, n); setDragFrom(null); }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- podpisany, krótkotrwały adres z prywatnego magazynu */}
            {img.url ? <img src={img.url} alt={`Zdjęcie ${n + 1}`} draggable={false} className="size-16 rounded object-contain bg-muted" /> : <div className="size-16 rounded bg-muted" />}
            <div className="min-w-0 flex-1 text-xs">
              <p className="font-medium">{n === 0 ? 'Zdjęcie główne' : `Zdjęcie ${n + 1}`}</p>
              <p className="text-muted-foreground">{img.source === 'upload' ? 'Z dysku' : 'Z Amazon'}{img.originalUrl && ' · edytowane'}{n < 4 && ` · opis, wiersz ${n + 1}`}</p>
            </div>
            {editable && (
              <div className="flex flex-col gap-0.5">
                <div className="flex gap-0.5">
                  <Button size="icon-xs" variant="ghost" aria-label="Ustaw jako główne" disabled={!!busy || n === 0} onClick={() => move(n, 0)}><Star /></Button>
                  <Button size="icon-xs" variant="ghost" aria-label="Przesuń wyżej" disabled={!!busy || n === 0} onClick={() => move(n, n - 1)}><ArrowUp /></Button>
                  <Button size="icon-xs" variant="ghost" aria-label="Przesuń niżej" disabled={!!busy || n === state.images.length - 1} onClick={() => move(n, n + 1)}><ArrowDown /></Button>
                </div>
                <div className="flex gap-0.5">
                  <Button size="icon-xs" variant="ghost" aria-label="Edytuj zdjęcie" disabled={!!busy || !img.url} onClick={() => setEditing({ img, n })}><Pencil /></Button>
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
                    fd.append('file', await fitForUpload(f), f.name);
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
                    <img src={amazonThumb(src)} alt="" className="size-full object-contain" loading="lazy" referrerPolicy="no-referrer" />
                  </button>
                ))}
              </div>
            </div>
          )}

          <Button className="w-full" variant={state.review ? 'outline' : 'default'} disabled={!!busy || !draftId || state.images.length === 0}
            onClick={async () => {
              if (!draftId) return;
              setBusy('review');
              // Potwierdzamy wersję zestawu, którą pracownik ma na ekranie; inna wersja → STALE i odświeżenie.
              const r = await confirmImages(draftId, state.version);
              setBusy(null);
              if (r.ok) { toast.success('Potwierdzono przegląd zdjęć'); reload(); }
              else {
                toast.error(r.error ?? 'Nie udało się potwierdzić przeglądu');
                if (r.code === 'STALE') reload();
              }
            }}>
            {state.review ? 'Potwierdź ponownie' : 'Potwierdzam przegląd zdjęć'}
          </Button>
        </>
      )}
      {editing?.img.url && (
        <ImageEditor open onOpenChange={(o) => { if (!o) setEditing(null); }}
          title={editing.n === 0 ? 'zdjęcie główne' : `zdjęcie ${editing.n + 1}`} url={editing.img.url} originalUrl={editing.img.originalUrl}
          onSave={async (jpeg) => {
            const fd = new FormData();
            fd.append('file', await fitForUpload(jpeg), 'edycja.jpg');
            fd.append('replace', editing.img.id);
            try {
              await api(`/api/drafts/${draftId}/images`, { method: 'POST', body: fd });
            } catch (e) {
              throw new Error(errorText(e, 'Nie udało się zapisać zdjęcia'));
            }
            await reload();
            toast.success('Zapisano edytowane zdjęcie — potwierdź ponownie przegląd zdjęć');
          }} />
      )}
      {state.review && (
        <p className="text-xs text-muted-foreground">
          Przegląd: {state.review.by || 'użytkownik'}, {new Date(state.review.at).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' })}. Każda zmiana zdjęć wymaga ponownego potwierdzenia.
        </p>
      )}
    </section>
  );
}
