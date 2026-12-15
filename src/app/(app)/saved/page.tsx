import type { Metadata } from 'next';
import { getWorkspace } from '@/lib/accounts';
import { parseAutoQueue } from '@/lib/autoQueueHelpers';
import { chatgptState } from '@/lib/chatgptClient';
import { activeServerAiProvider } from '@/lib/geminiClient';
import { supabaseServer } from '@/lib/supabase';
import { EmptyState } from '@/components/common';
import { SavedList, type SavedRow } from './SavedList';

export const maxDuration = 300;
export const metadata: Metadata = { title: 'Moja lista' };

export default async function SavedPage() {
  const { current, session } = await getWorkspace();
  if (!current) return <EmptyState title="Brak konta Allegro">Nie masz dostępu do żadnego konta Allegro.</EmptyState>;
  const sb = await supabaseServer();
  // RLS: tylko produkty zalogowanej osoby, także dla szefostwa.
  const [{ data, error }, chatgpt] = await Promise.all([
    sb.from('saved_products').select('id, name, amazon_url, asin, purchase_gross, purchase_read_at, note').order('created_at', { ascending: false }).limit(500),
    chatgptState(),
  ]);
  const urls = (data ?? []).map((r) => r.amazon_url as string);
  // Szkice z tych linków na wybranym koncie, najnowszy pierwszy. Po 100 linków, żeby adres zapytania nie był za długi.
  const chunks = Array.from({ length: Math.ceil(urls.length / 100) }, (_, i) => urls.slice(i * 100, i * 100 + 100));
  const drafts = (await Promise.all(chunks.map((c) => sb.from('drafts').select('id, amazon_url, status, allegro_offer_id, source_data, created_at, created_by')
    .eq('allegro_account_id', current.id).in('amazon_url', c).order('created_at', { ascending: false })))).flatMap((r) => r.data ?? []);
  const byUrl = new Map<string, (typeof drafts)[number]>();
  for (const d of drafts) if (!byUrl.has(d.amazon_url)) byUrl.set(d.amazon_url, d);

  const rows: SavedRow[] = (data ?? []).map((r) => {
    const d = byUrl.get(r.amazon_url);
    // Bez odczytu wtyczką nazwą jest sam ASIN, więc po wygenerowaniu bierzemy nazwę z danych szkicu.
    const read = (d?.source_data as { title?: unknown } | null)?.title;
    const name = r.name.endsWith(r.asin) && typeof read === 'string' && read ? read : r.name;
    return {
      id: r.id, name, url: r.amazon_url, asin: r.asin, note: r.note, readAt: r.purchase_read_at, purchaseGross: r.purchase_gross != null ? Number(r.purchase_gross) : null,
      draft: d ? { id: d.id, status: d.status, offerId: d.allegro_offer_id, autoQueue: parseAutoQueue(d.source_data), mine: d.created_by === session.userId } : null,
    };
  });
  const aiProvider = activeServerAiProvider();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-4xl font-bold tracking-tight">Moja lista</h1>
        <p className="mt-1 text-muted-foreground">Dodaj produkty z amazon.pl, zaznacz wybrane i wygeneruj oferty na konto {current.name}. Listę widzisz tylko Ty.</p>
      </div>
      {error ? <p role="alert" className="text-sm text-bad">Nie udało się wczytać listy. Odśwież stronę.</p>
        : <SavedList key={current.id} rows={rows} account={{ id: current.id, name: current.name }} aiEnabled={aiProvider !== null} aiProvider={aiProvider} chatgpt={chatgpt} />}
    </div>
  );
}
