'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Loader2, LogOut, Menu, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { switchAccount, signOut } from '@/app/actions';
import type { Account } from '@/lib/accounts';
import { ROLE_LABEL } from '@/lib/status';

type Props = {
  accounts: Account[];
  current: Account | null;
  user: { email?: string; role: keyof typeof ROLE_LABEL; fullAccess: boolean };
  children: React.ReactNode;
};

const ACCOUNT_COLOR: Record<string, string> = { tomify: 'bg-tomify', mikiseller: 'bg-mikiseller' };

export function AppShell({ accounts, current, user, children }: Props) {
  const pathname = usePathname();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [target, setTarget] = useState<Account | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  const nav = [
    { href: '/', label: 'Pulpit' },
    { href: '/lister', label: 'Nowa oferta' },
    { href: '/drafts', label: 'Szkice' },
    { href: '/offers', label: 'Oferty' },
    { href: '/settings/defaults', label: 'Ustawienia konta' },
    ...(user.fullAccess ? [{ href: '/settings/team', label: 'Zespół' }] : []),
  ];

  function choose(a: Account) {
    if (a.id === current?.id || pending) return;
    setTarget(a);
    start(async () => {
      await switchAccount(a.id);
      router.refresh();
    });
  }

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-40 border-b bg-background">
        <div className={cn('h-1', current ? ACCOUNT_COLOR[current.code] : 'bg-muted')} aria-hidden />
        <div className="mx-auto flex max-w-[1600px] items-center gap-3 px-4 py-2">
          <button className="md:hidden" onClick={() => setMenuOpen((o) => !o)} aria-label="Menu" aria-expanded={menuOpen}>
            {menuOpen ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
          <Link href="/" className="font-semibold tracking-tight">Wystawiarka</Link>
          <nav className="ml-4 hidden gap-1 md:flex" aria-label="Główna nawigacja">
            {nav.map((n) => (
              <Link key={n.href} href={n.href}
                className={cn('rounded-md px-3 py-1.5 text-sm hover:bg-muted',
                  (n.href === '/' ? pathname === '/' : pathname.startsWith(n.href)) && 'bg-muted font-medium')}>
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <div role="radiogroup" aria-label="Konto Allegro" className="flex rounded-lg border p-0.5">
              {accounts.map((a) => {
                const active = a.id === current?.id;
                return (
                  <button key={a.id} role="radio" aria-checked={active} onClick={() => choose(a)} disabled={pending}
                    className={cn('flex items-center gap-1.5 rounded-md px-3 py-1 text-sm transition-colors',
                      active ? cn(ACCOUNT_COLOR[a.code], 'font-semibold text-white') : 'text-muted-foreground hover:bg-muted')}>
                    {pending && target?.id === a.id && <Loader2 className="size-3.5 animate-spin" />}
                    {a.name}
                  </button>
                );
              })}
              {accounts.length === 0 && <span className="px-3 py-1 text-sm text-muted-foreground">Brak dostępu do kont</span>}
            </div>
            {current?.environment === 'sandbox' && (
              <span className="hidden rounded border border-warn/40 bg-warn-soft px-1.5 py-0.5 text-xs text-warn sm:inline">sandbox</span>
            )}
            <div className="hidden text-right text-xs leading-tight lg:block">
              <div>{user.email}</div>
              <div className="text-muted-foreground">{ROLE_LABEL[user.role]}</div>
            </div>
            <form action={signOut}>
              <button className="rounded-md p-1.5 hover:bg-muted" aria-label="Wyloguj"><LogOut className="size-4" /></button>
            </form>
          </div>
        </div>
        {menuOpen && (
          <nav className="flex flex-col border-t px-4 py-2 md:hidden" aria-label="Główna nawigacja">
            {nav.map((n) => (
              <Link key={n.href} href={n.href} onClick={() => setMenuOpen(false)} className="rounded-md px-2 py-2 text-sm hover:bg-muted">
                {n.label}
              </Link>
            ))}
          </nav>
        )}
      </header>
      <main className="relative mx-auto w-full max-w-[1600px] flex-1 px-4 py-6" aria-busy={pending}>
        {pending ? (
          // Podczas przełączania nie pokazujemy danych poprzedniego konta pod nazwą nowego.
          <div className="flex h-64 items-center justify-center gap-2 text-muted-foreground" role="status">
            <Loader2 className="size-5 animate-spin" /> Ładowanie danych konta {target?.name}…
          </div>
        ) : (
          children
        )}
      </main>
    </div>
  );
}
