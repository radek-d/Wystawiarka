import type { Metadata } from 'next';
import { getWorkspace } from '@/lib/accounts';
import { extractEanFromParams, type ParamValue } from '@/lib/allegroParams';
import { parseAutoQueue } from '@/lib/autoQueueHelpers';
import { validateOfferContent, type OfferContent, type ProductFacts } from '@/lib/offerContent';
import { eanConflictText, storedEanConflict } from '@/lib/eanCatalog';
import { chatgptState } from '@/lib/chatgptClient';
import { activeServerAiProvider } from '@/lib/geminiClient';
import { safeHttpsUrl } from '@/lib/safeUrl';
import { QUICK_REVIEW_STATUSES } from '@/lib/status';
import { supabaseServer } from '@/lib/supabase';
import { EmptyState } from '@/components/common';
import { DraftsQueue, type QueueRow } from './DraftsQueue';

export const maxDuration = 300;
export const metadata: Metadata = { title: 'Szkice' };

type Calc = { result?: { marginPct: number | null; profitNet: number }; meetsThreshold?: boolean; requiredMarginPct?: number } | null;

function extractGallery(sourceData: unknown): string[] {
  if (!sourceData || typeof sourceData !== 'object' || Array.isArray(sourceData)) return [];
  const raw = (sourceData as Record<string, unknown>).images;
  if (!Array.isArray(raw)) return [];
  return raw.filter((u): u is string => typeof u === 'string' && Boolean(safeHttpsUrl(u)));
}

export default async function DraftsPage() {
  const { current, session } = await getWorkspace();
  if (!current) return <EmptyState title="Brak konta Allegro">Nie masz dostępu do żadnego konta Allegro.</EmptyState>;

  const sb = await supabaseServer();
  const [{ data: drafts }, chatgpt] = await Promise.all([
    sb.from('drafts')
      .select('id, status, title, content, category_id, category_name, category_path, category_confirmed, parameters, source_data, price_gross, purchase_gross, calculation, image_set_version, allegro_offer_id, last_error, updated_at, created_at, amazon_url, created_by, profiles!drafts_created_by_fkey(full_name, email)')
      .eq('allegro_account_id', current.id)
      .order('updated_at', { ascending: false })
      .limit(200),
    chatgptState(),
  ]);

  const ids = (drafts ?? []).map((d) => d.id);
  const [{ data: reviews }, { data: images }, { data: deliveries }] = ids.length
    ? await Promise.all([
        sb.from('image_reviews').select('draft_id, image_set_version').in('draft_id', ids),
        sb.from('draft_images').select('draft_id').in('draft_id', ids),
        sb.from('draft_delivery').select('draft_id, delivery_date, handling_time, read_at, error').in('draft_id', ids),
      ])
    : [{ data: [] }, { data: [] }, { data: [] }];
  const deliveryByDraft = new Map((deliveries ?? []).map((x) => [x.draft_id, x]));

  const imageCountByDraft = new Map<string, number>();
  for (const img of images ?? []) {
    imageCountByDraft.set(img.draft_id, (imageCountByDraft.get(img.draft_id) ?? 0) + 1);
  }
  const reviewedVersionsByDraft = new Map<string, Set<number>>();
  for (const rev of reviews ?? []) {
    let set = reviewedVersionsByDraft.get(rev.draft_id);
    if (!set) {
      set = new Set<number>();
      reviewedVersionsByDraft.set(rev.draft_id, set);
    }
    set.add(rev.image_set_version);
  }

  const rows: QueueRow[] = (drafts ?? []).map((d) => {
    const imageCount = imageCountByDraft.get(d.id) ?? 0;
    const reviewed = imageCount > 0 && (reviewedVersionsByDraft.get(d.id)?.has(d.image_set_version) ?? false);
    const calc = d.calculation as Calc;
    const params = Array.isArray(d.parameters) ? (d.parameters as ParamValue[]) : [];
    const ean = extractEanFromParams(params);
    const conflict = storedEanConflict(d.source_data, ean, d.category_id);
    const missingParams = (d.source_data as { missingParams?: unknown } | null)?.missingParams;
    const facts = (d.source_data ?? {}) as ProductFacts;
    const content = d.content as OfferContent | null;
    // Te same zasady sprawdza serwer przed utworzeniem oferty; tu widać je przed akceptacją.
    const contentIssues = content && QUICK_REVIEW_STATUSES.has(d.status) ? validateOfferContent(content, { brand: typeof facts.brand === 'string' ? facts.brand : null }) : [];
    const missing = [
      !d.title && 'tytuł',
      !content && 'opis',
      contentIssues.length > 0 && `treść: ${contentIssues.map((i) => i.message).join('; ')}`,
      !d.category_id && 'kategoria',
      d.category_id && !d.category_confirmed && 'zatwierdzenie kategorii',
      !d.price_gross && 'cena',
      d.purchase_gross == null && 'koszt zakupu',
      !d.calculation && 'kalkulacja z prowizją',
      imageCount === 0 && 'zdjęcia',
      imageCount > 0 && !reviewed && 'przegląd zdjęć',
      Array.isArray(missingParams) && missingParams.length > 0 && `parametry: ${missingParams.join(', ')}`,
      conflict && 'właściwy EAN',
    ].filter(Boolean) as string[];
    const author = d.profiles as unknown as { full_name: string | null; email: string | null } | null;
    return {
      id: d.id,
      status: d.status,
      title: d.title,
      categoryName: d.category_name,
      price: d.price_gross != null ? Number(d.price_gross) : null,
      purchaseGross: d.purchase_gross != null ? Number(d.purchase_gross) : null,
      marginPct: calc?.result?.marginPct ?? null,
      meetsThreshold: calc?.meetsThreshold ?? null,
      requiredMarginPct: calc?.requiredMarginPct ?? null,
      imageCount,
      reviewed,
      missing,
      offerId: d.allegro_offer_id,
      lastError: d.last_error,
      updatedAt: d.updated_at,
      author: author?.full_name || author?.email || '—',
      amazonUrl: d.amazon_url,
      ean,
      category: d.category_id ? { id: d.category_id, name: d.category_name ?? '', path: d.category_path ?? '', confirmed: d.category_confirmed } : null,
      parameters: params,
      hasContent: !!content,
      // Treść i dane produktu tylko tam, gdzie jest coś do poprawienia w szybkiej weryfikacji.
      content: contentIssues.length ? content : null,
      facts: !content || contentIssues.length || !d.category_confirmed
        ? { title: facts.title, brand: facts.brand, bullets: facts.bullets, description: facts.description, specs: facts.specs, notes: facts.notes } : {},
      eanConflict: conflict ? eanConflictText(conflict) : null,
      amazonGallery: extractGallery(d.source_data),
      autoQueue: parseAutoQueue(d.source_data),
      mine: d.created_by === session.userId,
      delivery: deliveryByDraft.get(d.id) ?? null,
      // To samo co polityka drafts_delete w bazie; tu tylko do pokazania przycisku.
      // Szkic z ofertą: serwer usunie go dopiero, gdy Allegro potwierdzi, że oferty już nie ma.
      canDelete: (!!session.fullAccess || d.created_by === session.userId) && !['APPROVED', 'CREATING', 'UNCERTAIN', 'PENDING_PUBLISH'].includes(d.status),
    };
  });

  const aiProvider = activeServerAiProvider();
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Szkice — {current.name}</h1>
        <p className="text-sm text-muted-foreground">Kolejka szkiców konta {current.name}: automatyczne przygotowanie z linków Amazon, szybka weryfikacja, akceptacja i utworzenie oferty w Allegro.</p>
      </div>
      <DraftsQueue
        rows={rows}
        account={{ id: current.id, name: current.name }}
        aiEnabled={aiProvider !== null}
        aiProvider={aiProvider}
        chatgpt={chatgpt}
      />
    </div>
  );
}
