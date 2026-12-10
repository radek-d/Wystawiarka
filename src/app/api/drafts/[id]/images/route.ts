// Zdjęcia szkicu: dodanie z galerii Amazon (sourceUrl) lub z dysku (multipart), podmiana po edycji (multipart + replace),
// obrót, kolejność i usunięcie.
// Każda zmiana zestawu zwiększa image_set_version w bazie i unieważnia wcześniejszy przegląd zdjęć.
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { z } from 'zod';
import { errorResponse, HttpError, readJson, requireSession, supabaseServer } from '@/lib/supabase';

export const maxDuration = 60;

const BUCKET = 'product-images';
const AMAZON_IMAGE_HOSTS = /^(m\.media-amazon\.com|images-(na|eu|fe)\.ssl-images-amazon\.com)$/;
// Vercel odrzuca treść żądania powyżej ~4,5 MB jeszcze przed funkcją; przeglądarka zmniejsza większe pliki.
const MAX_BYTES = 4 * 1024 * 1024;
const TOO_LARGE = 'Plik jest za duży (limit 4 MB). Zmniejsz zdjęcie albo zapisz je jako JPEG.';
// Ochrona przed „bombą pikselową”: mały plik o ogromnej rozdzielczości.
const SHARP = { limitInputPixels: 40_000_000, failOn: 'error' } as const;

type Ctx = { params: Promise<{ id: string }> };

async function loadDraft(id: string) {
  if (!z.uuid().safeParse(id).success) throw new HttpError(404, 'Nie znaleziono szkicu');
  const sb = await supabaseServer();
  const { data: d } = await sb.from('drafts').select('id, allegro_account_id, status').eq('id', id).maybeSingle();
  if (!d) throw new HttpError(404, 'Nie znaleziono szkicu');
  if (!['DRAFT', 'PENDING_APPROVAL', 'NEEDS_FIX', 'ERROR'].includes(d.status)) {
    throw new HttpError(409, 'Zdjęć zaakceptowanego szkicu nie można zmieniać', 'LOCKED');
  }
  await requireSession({ accountId: d.allegro_account_id });
  return { sb, draft: d };
}

/** Normalizacja do JPEG (obsługa AVIF/WEBP/PNG, usunięcie metadanych). */
async function toJpeg(input: Buffer) {
  const img = sharp(input, SHARP).autoOrient().flatten({ background: '#ffffff' });
  const meta = await sharp(input, SHARP).metadata();
  if ((meta.width ?? 0) < 300 || (meta.height ?? 0) < 300) throw new HttpError(422, 'Zdjęcie jest za małe (minimum 300 × 300 px)');
  return img.resize({ width: 2560, height: 2560, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer();
}

async function fetchAmazonImage(raw: string) {
  let url: URL;
  try { url = new URL(raw); } catch { throw new HttpError(400, 'Nieprawidłowy adres zdjęcia'); }
  if (url.protocol !== 'https:' || !AMAZON_IMAGE_HOSTS.test(url.hostname)) throw new HttpError(400, 'Dozwolone są tylko zdjęcia z serwerów Amazon');
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (!res?.ok) throw new HttpError(502, 'Nie udało się pobrać zdjęcia z Amazon', 'IMAGE_FETCH');
  const buf = Buffer.from(await res.arrayBuffer());
  // Pobranie z Amazon nie przechodzi przez limit treści żądania Vercel, więc dopuszcza większe pliki.
  if (buf.length > 15 * 1024 * 1024) throw new HttpError(413, 'Zdjęcie z Amazon jest za duże', 'TOO_LARGE');
  return buf;
}

export async function POST(req: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const { sb, draft } = await loadDraft(id);
    let input: Buffer;
    let source: 'amazon' | 'upload';
    let sourceUrl: string | null = null;
    let replace: string | null = null;
    if (req.headers.get('content-type')?.startsWith('multipart/form-data')) {
      const form = await req.formData();
      const file = form.get('file');
      const r = form.get('replace');
      if (r !== null && (typeof r !== 'string' || !z.uuid().safeParse(r).success)) throw new HttpError(400, 'Nieprawidłowe zdjęcie do podmiany');
      replace = r;
      if (!(file instanceof File)) throw new HttpError(400, 'Brak pliku');
      if (file.size > MAX_BYTES) throw new HttpError(413, TOO_LARGE, 'TOO_LARGE');
      input = Buffer.from(await file.arrayBuffer());
      source = 'upload';
    } else {
      const b = await readJson(req, z.object({ sourceUrl: z.string().max(1000) }));
      input = await fetchAmazonImage(b.sourceUrl);
      source = 'amazon';
      sourceUrl = b.sourceUrl;
    }
    const jpeg = await toJpeg(input).catch((e) => {
      if (e instanceof HttpError) throw e;
      throw new HttpError(415, 'Nieobsługiwany lub uszkodzony plik obrazu');
    });
    const base = `${draft.allegro_account_id}/${draft.id}/${randomUUID()}`;
    const path = `${base}.jpg`;
    const up = await sb.storage.from(BUCKET).upload(path, jpeg, { contentType: 'image/jpeg' });
    if (up.error) throw new HttpError(503, 'Magazyn zdjęć jest niedostępny', 'STORAGE');

    if (replace) {
      // Edytowana wersja: nowy plik, original_path bez zmian (do „Przywróć oryginał”). Zmiana cofa przegląd zdjęć.
      const { data: row, error } = await sb.from('draft_images').update({ storage_path: path }).eq('id', replace).eq('draft_id', draft.id)
        .select('id, position, storage_path, source').maybeSingle();
      if (error || !row) {
        await sb.storage.from(BUCKET).remove([path]);
        throw new HttpError(404, 'Nie znaleziono zdjęcia do podmiany');
      }
      return Response.json({ image: row });
    }

    const { data: last } = await sb.from('draft_images').select('position').eq('draft_id', draft.id).order('position', { ascending: false }).limit(1).maybeSingle();
    const { data: row, error } = await sb.from('draft_images')
      .insert({ draft_id: draft.id, position: (last?.position ?? -1) + 1, storage_path: path, original_path: path, source, source_url: sourceUrl })
      .select('id, position, storage_path, source').single();
    if (error) {
      await sb.storage.from(BUCKET).remove([path]);
      throw new HttpError(403, 'Nie można dodać zdjęcia do tego szkicu');
    }
    return Response.json({ image: row });
  } catch (e) {
    return errorResponse(e);
  }
}

const Patch = z.union([
  z.object({ order: z.array(z.uuid()).min(1).max(16) }),
  z.object({ rotate: z.uuid(), degrees: z.union([z.literal(90), z.literal(180), z.literal(270)]) }),
]);

export async function PATCH(req: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const { sb, draft } = await loadDraft(id);
    const b = await readJson(req, Patch);
    if ('order' in b) {
      const { data: imgs } = await sb.from('draft_images').select('id').eq('draft_id', draft.id);
      const have = new Set((imgs ?? []).map((i) => i.id));
      if (b.order.length !== have.size || b.order.some((x) => !have.has(x))) throw new HttpError(409, 'Lista zdjęć zmieniła się, odśwież kreator', 'STALE');
      for (const [position, imageId] of b.order.entries()) {
        await sb.from('draft_images').update({ position }).eq('id', imageId).eq('draft_id', draft.id);
      }
      return Response.json({ ok: true });
    }
    const { data: img } = await sb.from('draft_images').select('id, storage_path').eq('id', b.rotate).eq('draft_id', draft.id).maybeSingle();
    if (!img) throw new HttpError(404, 'Nie znaleziono zdjęcia');
    const dl = await sb.storage.from(BUCKET).download(img.storage_path);
    if (dl.error) throw new HttpError(503, 'Magazyn zdjęć jest niedostępny', 'STORAGE');
    const rotated = await sharp(Buffer.from(await dl.data.arrayBuffer()), SHARP).rotate(b.degrees).jpeg({ quality: 90 }).toBuffer();
    const path = `${draft.allegro_account_id}/${draft.id}/${randomUUID()}.jpg`;
    const up = await sb.storage.from(BUCKET).upload(path, rotated, { contentType: 'image/jpeg' });
    if (up.error) throw new HttpError(503, 'Magazyn zdjęć jest niedostępny', 'STORAGE');
    await sb.from('draft_images').update({ storage_path: path }).eq('id', img.id);
    return Response.json({ ok: true, storage_path: path });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(req: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const { sb, draft } = await loadDraft(id);
    const imageId = new URL(req.url).searchParams.get('image');
    if (!imageId || !z.uuid().safeParse(imageId).success) throw new HttpError(400, 'Brak zdjęcia');
    const { data: img } = await sb.from('draft_images').delete().eq('id', imageId).eq('draft_id', draft.id).select('id').maybeSingle();
    if (!img) throw new HttpError(404, 'Nie znaleziono zdjęcia');
    // Pliki zostają w magazynie (historia przeglądów); sprzątanie osieroconych plików poza zakresem E2.
    return Response.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
