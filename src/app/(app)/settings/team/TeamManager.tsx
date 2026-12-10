'use client';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ConfirmDialog, Pill } from '@/components/common';
import { ROLE_LABEL } from '@/lib/status';
import type { Account } from '@/lib/accounts';
import { inviteMember, updateMember } from './actions';

type Member = { id: string; full_name: string; email: string | null; role: keyof typeof ROLE_LABEL | null; accounts: string[] };

export function TeamManager({ members, accounts, selfId }: { members: Member[]; accounts: Account[]; selfId: string }) {
  const [editing, setEditing] = useState<Member | null>(null);
  const [draft, setDraft] = useState<{ role: string; accounts: string[] }>({ role: 'employee', accounts: [] });
  const [inviteOpen, setInviteOpen] = useState(false);
  const accName = (id: string) => accounts.find((a) => a.id === id)?.name ?? '—';

  return (
    <>
      <div className="overflow-x-auto rounded-xl border bg-background">
        <table className="w-full text-sm">
          <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
            <tr><th className="p-3">Osoba</th><th className="p-3">Rola</th><th className="p-3">Konta Allegro</th><th className="p-3" /></tr>
          </thead>
          <tbody>
            {members.map((m) => (
              <tr key={m.id} className="border-b last:border-0">
                <td className="p-3"><div className="font-medium">{m.full_name || '—'}</div><div className="text-xs text-muted-foreground">{m.email}</div></td>
                <td className="p-3">{m.role ? <Pill tone={m.role === 'employee' ? 'neutral' : 'info'}>{ROLE_LABEL[m.role]}</Pill> : <Pill tone="warn">Bez roli</Pill>}</td>
                <td className="p-3">{m.accounts.map(accName).join(', ') || <span className="text-warn">Brak dostępu</span>}</td>
                <td className="p-3 text-right">
                  <Button size="sm" variant="outline" onClick={() => { setEditing(m); setDraft({ role: m.role ?? 'employee', accounts: m.accounts }); }}>
                    Zmień
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <form className="max-w-xl space-y-3 rounded-xl border bg-background p-4"
        onSubmit={(e) => { e.preventDefault(); setInviteOpen(true); }} id="invite">
        <h2 className="font-semibold">Zaproś osobę</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5"><Label htmlFor="fullName">Imię i nazwisko</Label><Input id="fullName" name="fullName" required /></div>
          <div className="space-y-1.5"><Label htmlFor="email">E-mail</Label><Input id="email" name="email" type="email" required /></div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="role">Rola</Label>
          <select id="role" name="role" className="h-8 w-full rounded-lg border bg-background px-2 text-sm" defaultValue="employee">
            {Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium">Dostęp do kont</legend>
          {accounts.map((a) => (
            <label key={a.id} className="flex items-center gap-2 text-sm"><input type="checkbox" name="accounts" value={a.id} defaultChecked /> {a.name}</label>
          ))}
        </fieldset>
        <Button type="submit">Wyślij zaproszenie</Button>
      </form>

      <ConfirmDialog open={inviteOpen} onOpenChange={setInviteOpen} title="Wysłać zaproszenie?"
        description="Nowa osoba dostanie e-mail z linkiem do ustawienia hasła." confirmLabel="Wyślij"
        onConfirm={async () => {
          const form = document.getElementById('invite') as HTMLFormElement;
          const r = await inviteMember(new FormData(form));
          if (!r.ok) return r.message;
          toast.success(r.message);
          form.reset();
          return null;
        }} />

      <ConfirmDialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}
        title={`Zmiana uprawnień: ${editing?.full_name || editing?.email}`}
        description="Zmiana ról i dostępu do kont wchodzi w życie od razu." confirmLabel="Potwierdź zmianę"
        onConfirm={async () => {
          const r = await updateMember(editing!.id, draft.role, draft.accounts);
          if (!r.ok) return r.message;
          toast.success(r.message);
          return null;
        }}>
        <div className="space-y-1.5">
          <Label htmlFor="edit-role">Rola</Label>
          <select id="edit-role" className="h-8 w-full rounded-lg border bg-background px-2 text-sm" value={draft.role}
            onChange={(e) => setDraft({ ...draft, role: e.target.value })} disabled={editing?.id === selfId}>
            {Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          {editing?.id === selfId && <p className="text-xs text-muted-foreground">Własnej roli nie zmienisz.</p>}
        </div>
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium">Dostęp do kont</legend>
          {accounts.map((a) => (
            <label key={a.id} className="flex items-center gap-2">
              <input type="checkbox" checked={draft.accounts.includes(a.id)}
                onChange={(e) => setDraft({ ...draft, accounts: e.target.checked ? [...draft.accounts, a.id] : draft.accounts.filter((x) => x !== a.id) })} />
              {a.name}
            </label>
          ))}
        </fieldset>
        <p className="rounded-md bg-muted p-2 text-xs">
          Przed: {editing?.role ? ROLE_LABEL[editing.role] : 'bez roli'}, {editing?.accounts.map(accName).join(', ') || 'brak kont'}<br />
          Po: {ROLE_LABEL[draft.role as keyof typeof ROLE_LABEL]}, {draft.accounts.map(accName).join(', ') || 'brak kont'}
        </p>
      </ConfirmDialog>
    </>
  );
}
