'use client';
// Edytor zdjęcia szkicu — narzędzia z edytora wtyczki GaleriaAmazon: maska pędzlem lub prostokątem, gumka,
// usunięcie zaznaczonego fragmentu, lekkie rozjaśnienie, cofanie/ponawianie, powiększenie, przywrócenie oryginału
// i pobranie kopii. „Zapisz w ofercie” podmienia zdjęcie w szkicu (co cofa potwierdzenie przeglądu zdjęć).
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { fillMaskedArea } from '@/lib/maskFill';

const ACCENT = '#ca82ff';
const BRIGHTEN = 'brightness(1.12)';
const HISTORY = 5;

export function ImageEditor({ open, onOpenChange, title, url, originalUrl, onSave }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string;
  url: string; originalUrl: string | null; onSave: (jpeg: Blob) => Promise<void>;
}) {
  const photoRef = useRef<HTMLCanvasElement>(null);
  const maskRef = useRef<HTMLCanvasElement>(null);
  const history = useRef<ImageData[]>([]);
  const future = useRef<ImageData[]>([]);
  const bounds = useRef<[number, number, number, number] | null>(null);
  const last = useRef<{ x: number; y: number } | null>(null);
  const pointer = useRef<number | null>(null);
  const rect = useRef<{ start: { x: number; y: number }; before: ImageData } | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const [status, setStatus] = useState('Wczytuję zdjęcie…');
  const [loaded, setLoaded] = useState(false);
  const [tool, setTool] = useState<'brush' | 'rectangle'>('brush');
  const [erase, setErase] = useState(false);
  const [brush, setBrush] = useState(12);
  const [zoom, setZoom] = useState(100);
  const [brighten, setBrighten] = useState(false);
  const [edited, setEdited] = useState(false);
  const [hasMask, setHasMask] = useState(false);
  const [hist, setHist] = useState({ undo: 0, redo: 0 });
  const [saving, setSaving] = useState(false);
  const [width, setWidth] = useState(0);

  const ctx = () => photoRef.current!.getContext('2d', { willReadFrequently: true })!;
  const paint = () => maskRef.current!.getContext('2d', { willReadFrequently: true })!;
  const syncHist = () => setHist({ undo: history.current.length, redo: future.current.length });

  const draw = useCallback(async (src: string, label: string, isCancelled?: () => boolean) => {
    setLoaded(false);
    setStatus('Wczytuję zdjęcie…');
    try {
      const res = await fetch(src);
      if (!res.ok) throw new Error();
      const bmp = await createImageBitmap(await res.blob());
      if (!mountedRef.current || !photoRef.current || !maskRef.current || isCancelled?.()) {
        bmp.close();
        return;
      }
      const photo = photoRef.current;
      const mask = maskRef.current;
      photo.width = mask.width = bmp.width;
      photo.height = mask.height = bmp.height;
      photo.getContext('2d', { willReadFrequently: true })!.drawImage(bmp, 0, 0);
      bmp.close();
      setWidth(photo.width);
      setLoaded(true);
      setStatus(`${label} · ${photo.width} × ${photo.height} px`);
    } catch {
      if (mountedRef.current && !isCancelled?.()) {
        setStatus('Nie udało się wczytać zdjęcia. Zamknij edytor i spróbuj ponownie.');
      }
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    history.current = [];
    future.current = [];
    bounds.current = null;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset stanu przy każdym otwarciu edytora
    setHist({ undo: 0, redo: 0 });
    setEdited(false); setBrighten(false); setHasMask(false); setZoom(100);
    // Płótna istnieją dopiero po zamontowaniu treści okna.
    let cancelled = false;
    const t = setTimeout(() => { void draw(url, 'Bieżąca wersja', () => cancelled); }, 0);
    return () => { cancelled = true; clearTimeout(t); };
  }, [open, url, draw]);

  function snapshot() {
    const p = photoRef.current!;
    history.current.push(ctx().getImageData(0, 0, p.width, p.height));
    if (history.current.length > HISTORY) history.current.shift();
    future.current = [];
    syncHist();
  }
  function clearMask() {
    const m = maskRef.current!;
    paint().clearRect(0, 0, m.width, m.height);
    bounds.current = null; last.current = null;
    setHasMask(false);
  }
  const restore = useCallback((from: React.RefObject<ImageData[]>, to: React.RefObject<ImageData[]>) => {
    if (!from.current.length) return;
    const p = photoRef.current!;
    const c = p.getContext('2d', { willReadFrequently: true })!;
    to.current.push(c.getImageData(0, 0, p.width, p.height));
    c.putImageData(from.current.pop()!, 0, 0);
    const m = maskRef.current!;
    m.getContext('2d')!.clearRect(0, 0, m.width, m.height);
    bounds.current = null;
    setHasMask(false);
    setEdited(true);
    setHist({ undo: history.current.length, redo: future.current.length });
  }, []);

  function point(e: React.PointerEvent) {
    const m = maskRef.current!;
    const box = m.getBoundingClientRect();
    return { x: (e.clientX - box.left) * m.width / box.width, y: (e.clientY - box.top) * m.height / box.height, scale: m.width / box.width };
  }
  function stroke(e: React.PointerEvent) {
    const { x, y, scale } = point(e);
    const r = brush * scale / 2;
    const p = paint();
    p.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
    p.strokeStyle = p.fillStyle = ACCENT;
    p.lineWidth = 2 * r; p.lineCap = 'round';
    if (last.current) { p.beginPath(); p.moveTo(last.current.x, last.current.y); p.lineTo(x, y); p.stroke(); }
    p.beginPath(); p.arc(x, y, r, 0, Math.PI * 2); p.fill();
    p.globalCompositeOperation = 'source-over';
    const b = bounds.current ?? [x, y, x, y];
    bounds.current = [Math.min(b[0], x - r), Math.min(b[1], y - r), Math.max(b[2], x + r), Math.max(b[3], y + r)];
    last.current = { x, y };
    setHasMask(true);
  }
  function onDown(e: React.PointerEvent) {
    if (pointer.current !== null || e.button !== 0 || !loaded) return;
    pointer.current = e.pointerId;
    maskRef.current!.setPointerCapture(e.pointerId);
    if (tool === 'rectangle') {
      const m = maskRef.current!;
      rect.current = { start: point(e), before: paint().getImageData(0, 0, m.width, m.height) };
    } else stroke(e);
  }
  function onMove(e: React.PointerEvent) {
    if (e.pointerId !== pointer.current) return;
    if (rect.current) {
      const cur = point(e);
      const m = maskRef.current!;
      const p = paint();
      p.putImageData(rect.current.before, 0, 0);
      p.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
      p.fillStyle = ACCENT;
      p.fillRect(rect.current.start.x, rect.current.start.y, cur.x - rect.current.start.x, cur.y - rect.current.start.y);
      p.globalCompositeOperation = 'source-over';
      bounds.current = [0, 0, m.width, m.height];
      setHasMask(true);
    } else stroke(e);
  }
  function onUp() { last.current = null; pointer.current = null; rect.current = null; }

  function apply() {
    const b = bounds.current;
    if (!b) return;
    const m = maskRef.current!;
    const x = Math.max(0, Math.floor(b[0]) - 2);
    const y = Math.max(0, Math.floor(b[1]) - 2);
    const w = Math.min(m.width, Math.ceil(b[2]) + 2) - x;
    const h = Math.min(m.height, Math.ceil(b[3]) + 2) - y;
    try {
      const result = fillMaskedArea(ctx().getImageData(x, y, w, h), paint().getImageData(x, y, w, h));
      snapshot();
      ctx().putImageData(result, x, y);
    } catch (err) {
      setStatus(`Nie udało się usunąć zaznaczenia: ${(err as Error).message}`);
      return;
    }
    clearMask();
    setEdited(true);
    setStatus('Sprawdź efekt. Możesz poprawić kolejny fragment albo zapisać zdjęcie w ofercie.');
  }

  async function resetOriginal() {
    snapshot();
    clearMask();
    setBrighten(false);
    await draw(originalUrl ?? url, originalUrl ? 'Oryginał' : 'Bieżąca wersja');
    if (!mountedRef.current) return;
    setEdited(!!originalUrl);
    setStatus('Przywrócono oryginał. Zapisz, aby użyć go w ofercie.');
  }

  /** Plik z bieżącego płótna z ewentualnym rozjaśnieniem. Do oferty JPEG (PNG w pełnej rozdzielczości przekracza limit uploadu). */
  function exportImage(type: 'image/jpeg' | 'image/png') {
    const p = photoRef.current!;
    let out = p;
    if (brighten || type === 'image/jpeg') {
      out = document.createElement('canvas');
      out.width = p.width; out.height = p.height;
      const o = out.getContext('2d')!;
      // JPEG nie ma przezroczystości — białe tło zamiast czarnego.
      o.fillStyle = '#ffffff';
      o.fillRect(0, 0, out.width, out.height);
      if (brighten) o.filter = BRIGHTEN;
      o.drawImage(p, 0, 0);
    }
    return new Promise<Blob>((ok, fail) => out.toBlob((b) => (b ? ok(b) : fail(new Error('Nie udało się przygotować pliku.'))), type, 0.92));
  }

  async function save() {
    setSaving(true);
    try {
      await onSave(await exportImage('image/jpeg'));
      onOpenChange(false);
    } catch (err) {
      setStatus((err as Error).message || 'Nie udało się zapisać zdjęcia');
    } finally {
      setSaving(false);
    }
  }
  async function download() {
    const blob = await exportImage('image/png');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `zdjecie-${Date.now()}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement).tagName);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) restore(future, history); else restore(history, future); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); restore(future, history); }
      else if ((e.key === '[' || e.key === ']') && !typing) { e.preventDefault(); setBrush((v) => Math.max(2, Math.min(60, v + (e.key === ']' ? 2 : -2)))); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, restore]);

  const changed = edited || brighten;
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!saving) onOpenChange(o); }}>
      <DialogContent className="max-h-[95vh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>Edytuj zdjęcie — {title}</DialogTitle>
          <DialogDescription>Zamaluj napis lub element, a potem kliknij „Usuń zaznaczone”. Skróty: [ / ] rozmiar pędzla · Ctrl+Z cofnij · Ctrl+Y ponów.</DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          <label className="flex items-center gap-1.5">Tryb
            <select className="rounded-md border bg-background px-2 py-1" value={tool} onChange={(e) => setTool(e.target.value as 'brush' | 'rectangle')}>
              <option value="brush">Pędzel</option><option value="rectangle">Prostokąt</option>
            </select>
          </label>
          <label className="flex items-center gap-1.5">Pędzel <input type="range" min={2} max={60} value={brush} onChange={(e) => setBrush(Number(e.target.value))} aria-valuetext={`${brush} px`} /></label>
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={erase} onChange={(e) => setErase(e.target.checked)} /> Gumka maski</label>
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={brighten} disabled={!loaded} onChange={(e) => setBrighten(e.target.checked)} /> Lekko rozjaśnij</label>
          <label className="flex items-center gap-1.5">Powiększenie <input type="range" min={100} max={300} step={25} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} /><output className="w-10 tabular-nums">{zoom}%</output></label>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={!hasMask} onClick={clearMask}>Wyczyść zaznaczenie</Button>
          <Button size="sm" disabled={!hasMask} onClick={apply}>Usuń zaznaczone</Button>
          <Button size="sm" variant="outline" disabled={!hist.undo} onClick={() => restore(history, future)}>Cofnij</Button>
          <Button size="sm" variant="outline" disabled={!hist.redo} onClick={() => restore(future, history)}>Ponów</Button>
          <Button size="sm" variant="outline" disabled={!loaded} onClick={resetOriginal}>Przywróć oryginał</Button>
          <Button size="sm" variant="ghost" disabled={!loaded} onClick={download}>Pobierz kopię PNG</Button>
        </div>
        <p role="status" className="text-sm text-muted-foreground">{status}</p>

        <div className="max-h-[60vh] overflow-auto rounded-lg border bg-muted">
          <div className="relative mx-auto" style={{ width: width ? `${Math.min(width, 900) * zoom / 100}px` : undefined }}>
            <canvas ref={photoRef} className="block h-auto w-full bg-white" style={{ filter: brighten ? BRIGHTEN : undefined }} />
            <canvas ref={maskRef} aria-label="Zamaluj napis myszą lub dotykiem"
              className="absolute inset-0 size-full cursor-crosshair touch-none opacity-65"
              onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onLostPointerCapture={onUp} />
          </div>
        </div>

        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>Anuluj</Button>
          <Button disabled={!loaded || !changed || hasMask || saving} onClick={save}
            title={hasMask ? 'Najpierw usuń lub wyczyść zaznaczenie' : undefined}>
            {saving ? 'Zapisywanie…' : 'Zapisz w ofercie'}
          </Button>
        </div>
        {hasMask && <p className="text-right text-xs text-muted-foreground">Najpierw usuń lub wyczyść zaznaczenie.</p>}
      </DialogContent>
    </Dialog>
  );
}
