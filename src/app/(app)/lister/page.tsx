import type { Metadata } from 'next';
import { z } from 'zod';
import { getWorkspace } from '@/lib/accounts';
import { supabaseServer } from '@/lib/supabase';
import { chatgptConfig } from '@/lib/chatgptClient';
import { activeServerAiProvider } from '@/lib/geminiClient';
import { EmptyState } from '@/components/common';
import { ListerClient, type DraftRecord } from '@/components/lister/ListerClient';

export const metadata: Metadata = { title: 'Nowa oferta' };

export default async function ListerPage({ searchParams }: { searchParams: Promise<{ draft?: string }> }) {
  const { current, accounts } = await getWorkspace();
  const { draft: draftId } = await searchParams;
  if (draftId && !z.uuid().safeParse(draftId).success) {
    return <EmptyState title="Nie znaleziono szkicu">Szkic nie istnieje albo nie masz dostępu do jego konta Allegro.</EmptyState>;
  }

  const hasChatgptConfig = !!chatgptConfig();
  const sb = draftId || hasChatgptConfig ? await supabaseServer() : null;
  const [draftRes, gptRes] = await Promise.all([
    draftId && sb
      ? sb.from('drafts')
          .select('id, allegro_account_id, status, amazon_url, source_data, title, content, category_id, category_name, category_path, category_confirmed, parameters, price_gross, purchase_gross, purchase_read_at, stock, calculation, last_error, updated_at, draft_delivery(delivery_date, delivery_text, read_at, checked_at, error)')
          .eq('id', draftId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    hasChatgptConfig && sb
      ? sb.rpc('chatgpt_connection_status')
      : Promise.resolve({ data: null }),
  ]);

  let draft: DraftRecord | null = null;
  if (draftId) {
    if (!draftRes.data) return <EmptyState title="Nie znaleziono szkicu">Szkic nie istnieje albo nie masz dostępu do jego konta Allegro.</EmptyState>;
    const raw = draftRes.data as unknown as DraftRecord & { draft_delivery: DraftRecord['draft_delivery'] | NonNullable<DraftRecord['draft_delivery']>[] };
    draft = { ...raw, draft_delivery: Array.isArray(raw.draft_delivery) ? raw.draft_delivery[0] ?? null : raw.draft_delivery };
  }

  const g = (gptRes.data as { status: string; plan_usage: boolean }[] | null)?.[0];
  const chatgpt = !hasChatgptConfig ? 'unconfigured' : g?.status === 'connected' && g.plan_usage ? 'ready' : 'disconnected';
  const account = draft ? accounts.find((a) => a.id === draft.allegro_account_id) : current;
  if (!account) return <EmptyState title="Brak konta Allegro">Nie masz dostępu do żadnego konta Allegro. Poproś administratora o dostęp.</EmptyState>;
  const aiProvider = activeServerAiProvider();
  return <ListerClient key={draft?.id ?? `new-${account.id}`} account={account} draft={draft} viewAccountId={current?.id ?? null}
    aiEnabled={aiProvider !== null} aiProvider={aiProvider} chatgpt={chatgpt} />;
}
