import type { Metadata } from 'next';
import { getWorkspace } from '@/lib/accounts';
import { supabaseServer } from '@/lib/supabase';
import { NoAccess } from '@/components/common';
import { TeamManager } from './TeamManager';

export const metadata: Metadata = { title: 'Zespół' };

export default async function TeamPage() {
  const { session, accounts } = await getWorkspace();
  if (!session.fullAccess) return <NoAccess what="Zarządzanie zespołem" />;
  const sb = await supabaseServer();
  const [{ data: profiles }, { data: roles }, { data: access }] = await Promise.all([
    sb.from('profiles').select('id, full_name, email').order('full_name'),
    sb.from('team_memberships').select('user_id, role'),
    sb.from('account_access').select('user_id, allegro_account_id'),
  ]);
  const members = (profiles ?? []).map((p) => ({
    ...p,
    role: roles?.find((r) => r.user_id === p.id)?.role ?? null,
    accounts: (access ?? []).filter((a) => a.user_id === p.id).map((a) => a.allegro_account_id),
  }));
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Zespół i uprawnienia</h1>
        <p className="text-sm text-muted-foreground">Role i dostęp do kont Allegro. Każda zmiana wymaga potwierdzenia.</p>
      </div>
      <TeamManager members={members} accounts={accounts} selfId={session.userId} />
    </div>
  );
}
