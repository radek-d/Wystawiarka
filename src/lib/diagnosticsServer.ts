import 'server-only';
// Zapis błędów do diagnostyki: powtórka tej samej otwartej sprawy zwiększa licznik zamiast dodawać wiersz.
import { supabaseAdmin } from '@/lib/supabase';

type DiagnosticInput = { module: string; code: string; message: string; accountId: string | null; draftId?: string | null; operationId?: string | null; offerId?: string | null };

/** shortcut: dwa błędy w tej samej chwili mogą dać dwa wiersze; panel i tak łączy je w jedną sprawę. */
export async function logDiagnostic(d: DiagnosticInput) {
  const admin = supabaseAdmin();
  let q = admin.from('diagnostic_events').select('id, occurrences, ref').eq('module', d.module).eq('code', d.code).eq('message', d.message).is('resolved_at', null);
  q = d.accountId ? q.eq('allegro_account_id', d.accountId) : q.is('allegro_account_id', null);
  const { data: open } = await q.order('id', { ascending: false }).limit(1).maybeSingle();
  if (!open) {
    await admin.from('diagnostic_events').insert({
      module: d.module, code: d.code, message: d.message, allegro_account_id: d.accountId,
      ref: { draft_id: d.draftId ?? null, operation_id: d.operationId ?? null, offer_id: d.offerId ?? null },
    });
    return;
  }
  const ref = (open.ref ?? {}) as { draft_id?: string; draft_ids?: string[] };
  const draftIds = [...new Set([...(ref.draft_ids ?? []), ref.draft_id, d.draftId].filter((x): x is string => !!x))].slice(-50);
  await admin.from('diagnostic_events').update({
    occurrences: open.occurrences + 1, last_seen_at: new Date().toISOString(),
    ref: { ...ref, draft_ids: draftIds, operation_id: d.operationId ?? null, offer_id: d.offerId ?? null },
  }).eq('id', open.id);
}

/** Utworzona oferta zamyka błędy publikacji tego szkicu; sprawa wspólna dla kilku szkiców zostaje otwarta. */
export async function resolvePublishDiagnostics(draftId: string) {
  const admin = supabaseAdmin();
  const { data } = await admin.from('diagnostic_events').select('id, ref').eq('module', 'allegro_publish').eq('ref->>draft_id', draftId).is('resolved_at', null);
  const ids = (data ?? []).filter((e) => ((e.ref as { draft_ids?: string[] }).draft_ids ?? []).every((x) => x === draftId)).map((e) => e.id);
  if (ids.length) await admin.from('diagnostic_events').update({ resolved_at: new Date().toISOString() }).in('id', ids);
}

/** Udana synchronizacja konta zamyka otwarte błędy synchronizacji tego konta. */
export async function resolveSyncDiagnostics(accountId: string) {
  await supabaseAdmin().from('diagnostic_events').update({ resolved_at: new Date().toISOString() })
    .eq('module', 'allegro_sync').eq('allegro_account_id', accountId).is('resolved_at', null);
}
