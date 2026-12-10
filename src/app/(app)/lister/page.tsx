import type { Metadata } from 'next';
import { getWorkspace } from '@/lib/accounts';
import { supabaseServer } from '@/lib/supabase';
import { chatgptConfig } from '@/lib/chatgptClient';
import { EmptyState } from '@/components/common';
import { ListerClient, type DraftRecord } from '@/components/lister/ListerClient';

export const metadata: Metadata = { title: 'Nowa oferta' };

export default async function ListerPage({ searchParams }: { searchParams: Promise<{ draft?: string }> }) {
  const { current, accounts } = await getWorkspace();
  const { draft: draftId } = await searchParams;
  let draft: DraftRecord | null = null;
  if (draftId) {
    const sb = await supabaseServer();
    const { data } = await sb.from('drafts')
      .select('id, allegro_account_id, status, amazon_url, source_data, title, content, category_id, category_name, category_path, category_confirmed, parameters, price_gross, purchase_gross, purchase_read_at, stock, calculation, last_error, updated_at')
      .eq('id', draftId).maybeSingle();
    if (!data) return <EmptyState title="Nie znaleziono szkicu">Szkic nie istnieje albo nie masz dostępu do jego konta Allegro.</EmptyState>;
    draft = data as DraftRecord;
  }
  const sbc = await supabaseServer();
  const { data: gpt } = await sbc.rpc('chatgpt_connection_status');
  const g = (gpt as { status: string; plan_usage: boolean }[] | null)?.[0];
  const chatgpt = !chatgptConfig() ? 'unconfigured' : g?.status === 'connected' && g.plan_usage ? 'ready' : 'disconnected';
  const account = draft ? accounts.find((a) => a.id === draft.allegro_account_id) : current;
  if (!account) return <EmptyState title="Brak konta Allegro">Nie masz dostępu do żadnego konta Allegro. Poproś administratora o dostęp.</EmptyState>;
  return <ListerClient key={draft?.id ?? `new-${account.id}`} account={account} draft={draft} viewAccountId={current?.id ?? null}
    aiEnabled={!!process.env.ANTHROPIC_API_KEY} chatgpt={chatgpt} />;
}
