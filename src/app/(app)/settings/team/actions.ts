'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireSession, supabaseAdmin, supabaseServer } from '@/lib/supabase';

const roleSchema = z.enum(['manager', 'admin', 'employee']);

export type ActionResult = { ok: true; message: string } | { ok: false; message: string };

const fail = (e: unknown): ActionResult => ({ ok: false, message: e instanceof Error ? e.message : 'Nie udało się zapisać' });

/** Zaproszenie nowej osoby: e-mail z linkiem do ustawienia hasła, rola i dostęp do kont. */
export async function inviteMember(form: FormData): Promise<ActionResult> {
  try {
    await requireSession({ fullAccess: true });
    const data = z.object({
      email: z.email(),
      fullName: z.string().trim().min(2),
      role: roleSchema,
      accounts: z.array(z.uuid()).min(1, 'Wybierz co najmniej jedno konto Allegro'),
    }).parse({
      email: form.get('email'), fullName: form.get('fullName'), role: form.get('role'), accounts: form.getAll('accounts'),
    });
    const admin = supabaseAdmin();
    const { data: invited, error } = await admin.auth.admin.inviteUserByEmail(data.email, {
      data: { full_name: data.fullName },
      redirectTo: `${process.env.NEXT_PUBLIC_APP_URL}/auth/set-password`,
    });
    if (error) throw new Error(`Zaproszenie nie wysłane: ${error.message}`);
    const userId = invited.user.id;
    const { error: e1 } = await admin.from('team_memberships').upsert({ user_id: userId, role: data.role });
    const { error: e2 } = await admin.from('account_access').upsert(data.accounts.map((a) => ({ user_id: userId, allegro_account_id: a })));
    if (e1 || e2) throw new Error('Zaproszenie wysłane, ale nie zapisano roli lub dostępu. Popraw je na liście.');
    revalidatePath('/settings/team');
    return { ok: true, message: `Wysłano zaproszenie do ${data.email}` };
  } catch (e) {
    return fail(e);
  }
}

/** Zmiana roli i dostępu do kont (po potwierdzeniu w oknie dialogowym). RLS dodatkowo wymaga pełnych uprawnień. */
export async function updateMember(userId: string, role: string, accounts: string[]): Promise<ActionResult> {
  try {
    const s = await requireSession({ fullAccess: true });
    const r = roleSchema.parse(role);
    z.array(z.uuid()).parse(accounts);
    if (userId === s.userId && r === 'employee') throw new Error('Nie możesz odebrać sobie pełnych uprawnień');
    const sb = await supabaseServer();
    const { error: e1 } = await sb.from('team_memberships').update({ role: r }).eq('user_id', userId);
    if (e1) throw new Error('Nie zapisano roli');
    // Najpierw dodajemy nowe dostępy, potem usuwamy zbędne — błąd nie zostawi osoby bez żadnego konta.
    if (accounts.length) {
      const { error: e3 } = await sb.from('account_access')
        .upsert(accounts.map((a) => ({ user_id: userId, allegro_account_id: a })), { ignoreDuplicates: true });
      if (e3) throw new Error('Nie zapisano dostępu');
    }
    let del = sb.from('account_access').delete().eq('user_id', userId);
    if (accounts.length) del = del.not('allegro_account_id', 'in', `(${accounts.join(',')})`);
    const { error: e2 } = await del;
    if (e2) throw new Error('Nie zapisano dostępu');
    revalidatePath('/settings/team');
    return { ok: true, message: 'Zapisano zmiany' };
  } catch (e) {
    return fail(e);
  }
}
