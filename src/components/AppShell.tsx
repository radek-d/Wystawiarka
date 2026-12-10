'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { FilePlus2, FileStack, LayoutGrid, List, Loader2, LogOut, Menu, Settings, Users, X } from 'lucide-react';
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
    { href: '/', label: 'Przegląd', icon: LayoutGrid },
    { href: '/offers', label: 'Oferty', icon: List },
    { href: '/lister', label: 'Nowa oferta', icon: FilePlus2 },
    { href: '/drafts', label: 'Szkice', icon: FileStack },
    ...(user.fullAccess ? [{ href: '/settings/team', label: 'Zespół', icon: Users }] : []),
    { href: '/settings/defaults', label: 'Ustawienia', icon: Settings },
  ];
  const isActive = (href: string) => (href === '/' ? pathname === '/' : pathname.startsWith(href));
  const crumb = nav.find((n) => isActive(n.href))?.label ?? 'Panel';

  function choose(a: Account) {
    if (a.id === current?.id || pending) return;
    setTarget(a);
    start(async () => {
      await switchAccount(a.id);
      router.refresh();
    });
  }

  const sidebar = (
    <div className="flex h-full flex-col gap-6 p-4">
      <Link href="/" className="flex items-center gap-3 px-1" onClick={() => setMenuOpen(false)}>
        <span className="grid size-11 place-items-center rounded-xl bg-sidebar-primary text-xl font-bold text-sidebar-primary-foreground">
          {current?.name.charAt(0) ?? 'W'}
        </span>
        <span className="leading-tight">
          <span className="block text-lg font-bold">{current?.name ?? 'Wystawiarka'}</span>
          <span className="block text-xs text-sidebar-foreground/70">Panel sprzedaży</span>
        </span>
      </Link>

      <div role="radiogroup" aria-label="Konto Allegro" className="grid gap-1 rounded-xl bg-sidebar-accent/60 p-1">
        {accounts.map((a) => {
          const active = a.id === current?.id;
          return (
            <button key={a.id} role="radio" aria-checked={active} onClick={() => choose(a)} disabled={pending}
              className={cn('flex items-center gap-2 rounded-lg px-3 py-1.5 text-left text-sm transition-colors',
                active ? 'bg-sidebar font-semibold text-sidebar-accent-foreground' : 'text-sidebar-foreground/70 hover:text-sidebar-accent-foreground')}>
              <span className={cn('size-2 rounded-full', ACCOUNT_COLOR[a.code] ?? 'bg-muted')} aria-hidden />
              {a.name}
              {a.environment === 'sandbox' && <span className="ml-auto text-[10px] uppercase opacity-70">sandbox</span>}
              {pending && target?.id === a.id && <Loader2 className="ml-auto size-3.5 animate-spin" />}
            </button>
          );
        })}
        {accounts.length === 0 && <span className="px-3 py-1.5 text-sm text-sidebar-foreground/70">Brak dostępu do kont</span>}
      </div>

      <nav className="grid gap-1" aria-label="Główna nawigacja">
        {nav.map((n) => (
          <Link key={n.href} href={n.href} onClick={() => setMenuOpen(false)} aria-current={isActive(n.href) ? 'page' : undefined}
            className={cn('flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors hover:bg-sidebar-accent',
              isActive(n.href) && 'bg-sidebar-accent text-sidebar-accent-foreground')}>
            <n.icon className="size-4" /> {n.label}
          </Link>
        ))}
      </nav>

      <div className="mt-auto flex items-center gap-3 border-t border-sidebar-border pt-4">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-sidebar-accent text-sm font-bold">
          {(user.email ?? '?').charAt(0).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1 text-xs leading-tight">
          <div className="truncate">{user.email}</div>
          <div className="text-sidebar-foreground/70">{ROLE_LABEL[user.role]}</div>
        </div>
        <form action={signOut}>
          <button className="rounded-md p-1.5 hover:bg-sidebar-accent" aria-label="Wyloguj"><LogOut className="size-4" /></button>
        </form>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen md:grid md:grid-cols-[15rem_1fr]">
      <aside className="sticky top-0 hidden h-screen bg-sidebar text-sidebar-foreground md:block">{sidebar}</aside>
      {menuOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <button className="absolute inset-0 bg-black/40" aria-label="Zamknij menu" onClick={() => setMenuOpen(false)} />
          <aside className="relative h-full w-64 bg-sidebar text-sidebar-foreground">{sidebar}</aside>
        </div>
      )}
      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-40 flex items-center gap-3 border-b bg-card px-4 py-3 md:px-8">
          <button className="md:hidden" onClick={() => setMenuOpen((o) => !o)} aria-label="Menu" aria-expanded={menuOpen}>
            {menuOpen ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
          <p className="text-sm text-muted-foreground">
            <span className="hidden sm:inline">Panel sprzedaży / </span><span className="text-foreground">{crumb}</span>
          </p>
          {current && (
            <span className="ml-auto flex items-center gap-2 text-sm font-medium">
              <span className={cn('size-2 rounded-full', ACCOUNT_COLOR[current.code])} aria-hidden />
              Konto: {current.name}
            </span>
          )}
        </header>
        <main className="w-full flex-1 px-4 py-8 md:px-8" aria-busy={pending}>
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
    </div>
  );
}
