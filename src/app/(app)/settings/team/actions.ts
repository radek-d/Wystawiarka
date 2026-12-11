'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { ConfigError, HttpError, requireSession, supabaseAdmin, supabaseServer } from '@/lib/supabase';

const roleSchema = z.enum(['manager', 'admin', 'employee']);

export type ActionResult = { ok: true; message: string } | { ok: false; message: string };

class ActionError extends Error {}

const fail = (e: unknown): ActionResult => {
  if (e instanceof z.ZodError) return { ok: false, message: e.issues[0]?.message || 'Nieprawidłowe dane formularza' };
  if (e instanceof HttpError || e instanceof ConfigError || e instanceof ActionError) return { ok: false, message: e.message };
  console.error('team action error', e instanceof Error ? e.message : e);
  return { ok: false, message: 'Nie udało się zapisać' };
};

function appInviteRedirectUrl(): string {
  const raw = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!raw) throw new ConfigError('Brak konfiguracji NEXT_PUBLIC_APP_URL na serwerze');
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new ConfigError('Nieprawidłowy adres NEXT_PUBLIC_APP_URL w konfiguracji serwera');
  }
  if (!/^https?:$/.test(parsed.protocol)) {
    throw new ConfigError('Nieprawidłowy adres NEXT_PUBLIC_APP_URL w konfiguracji serwera');
  }
  return new URL('/auth/set-password', parsed).toString();
}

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
    const redirectTo = appInviteRedirectUrl();
    const admin = supabaseAdmin();
    const { data: invited, error } = await admin.auth.admin.inviteUserByEmail(data.email, {
      data: { full_name: data.fullName },
      redirectTo,
    });
    if (error) throw new ActionError(`Zaproszenie nie wysłane: ${error.message}`);
    const userId = invited.user.id;
    const { error: e1 } = await admin.from('team_memberships').upsert({ user_id: userId, role: data.role });
    const { error: e2 } = await admin.from('account_access').upsert(data.accounts.map((a) => ({ user_id: userId, allegro_account_id: a })));
    if (e1 || e2) throw new ActionError('Zaproszenie wysłane, ale nie zapisano roli lub dostępu. Popraw je na liście.');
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
    const targetUserId = z.uuid().parse(userId);
    const r = roleSchema.parse(role);
    const validAccounts = z.array(z.uuid()).parse(accounts);
    if (targetUserId === s.userId && r === 'employee') throw new ActionError('Nie możesz odebrać sobie pełnych uprawnień');
    const sb = await supabaseServer();
    const { error: e1 } = await sb.from('team_memberships').update({ role: r }).eq('user_id', targetUserId);
    if (e1) throw new ActionError('Nie zapisano roli');
    // Najpierw dodajemy nowe dostępy, potem usuwamy zbędne — błąd nie zostawi osoby bez żadnego konta.
    if (validAccounts.length) {
      const { error: e3 } = await sb.from('account_access')
        .upsert(validAccounts.map((a) => ({ user_id: targetUserId, allegro_account_id: a })), { ignoreDuplicates: true });
      if (e3) throw new ActionError('Nie zapisano dostępu');
    }
    let del = sb.from('account_access').delete().eq('user_id', targetUserId);
    if (validAccounts.length) del = del.not('allegro_account_id', 'in', `(${validAccounts.join(',')})`);
    const { error: e2 } = await del;
    if (e2) throw new ActionError('Nie zapisano dostępu');
    revalidatePath('/settings/team');
    return { ok: true, message: 'Zapisano zmiany' };
  } catch (e) {
    return fail(e);
  }
}
