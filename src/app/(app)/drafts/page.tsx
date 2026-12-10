import type { Metadata } from 'next';
import { getWorkspace } from '@/lib/accounts';
import { getSession, supabaseServer } from '@/lib/supabase';
import { EmptyState } from '@/components/common';
import { DraftsQueue, type QueueRow } from './DraftsQueue';

export const metadata: Metadata = { title: 'Szkice' };

type Calc = { result?: { marginPct: number | null; profitNet: number }; meetsThreshold?: boolean; requiredMarginPct?: number } | null;

export default async function DraftsPage() {
  const { current } = await getWorkspace();
  if (!current) return <EmptyState title="Brak konta Allegro">Nie masz dostępu do żadnego konta Allegro.</EmptyState>;
  const [sb, session] = await Promise.all([supabaseServer(), getSession()]);
  const { data: drafts } = await sb.from('drafts')
    .select('id, status, title, content, category_id, category_name, category_confirmed, price_gross, purchase_gross, calculation, image_set_version, allegro_offer_id, last_error, updated_at, created_at, amazon_url, created_by, profiles!drafts_created_by_fkey(full_name, email)')
    .eq('allegro_account_id', current.id).order('updated_at', { ascending: false }).limit(200);
  const ids = (drafts ?? []).map((d) => d.id);
  const [{ data: reviews }, { data: images }] = ids.length
    ? await Promise.all([
        sb.from('image_reviews').select('draft_id, image_set_version').in('draft_id', ids),
        sb.from('draft_images').select('draft_id').in('draft_id', ids),
      ])
    : [{ data: [] }, { data: [] }];

  const rows: QueueRow[] = (drafts ?? []).map((d) => {
    const imageCount = (images ?? []).filter((i) => i.draft_id === d.id).length;
    const reviewed = imageCount > 0 && (reviews ?? []).some((r) => r.draft_id === d.id && r.image_set_version === d.image_set_version);
    const calc = d.calculation as Calc;
    const missing = [
      !d.title && 'tytuł',
      d.title && [...d.title].length > 75 && 'tytuł do 75 znaków',
      !d.content && 'opis',
      !d.category_id && 'kategoria',
      d.category_id && !d.category_confirmed && 'zatwierdzenie kategorii',
      !d.price_gross && 'cena',
      d.purchase_gross == null && 'koszt zakupu',
      !d.calculation && 'kalkulacja z prowizją',
      imageCount === 0 && 'zdjęcia',
      imageCount > 0 && !reviewed && 'przegląd zdjęć',
    ].filter(Boolean) as string[];
    const author = d.profiles as unknown as { full_name: string | null; email: string | null } | null;
    return {
      id: d.id, status: d.status, title: d.title, category: d.category_name, price: d.price_gross != null ? Number(d.price_gross) : null,
      marginPct: calc?.result?.marginPct ?? null, meetsThreshold: calc?.meetsThreshold ?? null, requiredMarginPct: calc?.requiredMarginPct ?? null,
      imageCount, reviewed, missing, offerId: d.allegro_offer_id, lastError: d.last_error, updatedAt: d.updated_at,
      author: author?.full_name || author?.email || '—', amazonUrl: d.amazon_url,
      // To samo co polityka drafts_delete w bazie; tu tylko do pokazania przycisku.
      canDelete: (!!session?.fullAccess || d.created_by === session?.userId) && !d.allegro_offer_id && !['APPROVED', 'CREATING', 'UNCERTAIN'].includes(d.status),
    };
  });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Szkice — {current.name}</h1>
        <p className="text-sm text-muted-foreground">Kolejka szkiców konta {current.name}: braki, przegląd zdjęć, akceptacja i utworzenie oferty w Allegro.</p>
      </div>
      <DraftsQueue rows={rows} accountName={current.name} />
    </div>
  );
}
