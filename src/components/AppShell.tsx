'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Bell, Activity, Bookmark, FilePlus2, FileStack, KeyRound, LayoutGrid, List, Loader2, LogOut, Menu, Percent, Settings, Sparkles, Users, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { switchAccount, signOut } from '@/app/actions';
import type { Account } from '@/lib/accounts';
import { ROLE_LABEL } from '@/lib/status';
import { ThemeToggle } from '@/components/ThemeToggle';
import { DeliveryRefresher } from '@/components/DeliveryRefresher';
import { ExtensionUpdateDialog } from '@/components/ExtensionUpdateDialog';
import { useUnreadAlerts } from '@/components/useUnreadAlerts';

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
  const unread = useUnreadAlerts(current?.id);

  const groups = [
    { label: 'Sprzedaż', items: [
      { href: '/', label: 'Przegląd', icon: LayoutGrid },
      { href: '/offers', label: 'Oferty', icon: List },
      { href: '/lister', label: 'Nowa oferta', icon: FilePlus2 },
      { href: '/saved', label: 'Moja lista', icon: Bookmark },
      { href: '/drafts', label: 'Szkice', icon: FileStack },
      { href: '/alerts', label: 'Alerty', icon: Bell },
    ] },
    { label: 'Konfiguracja', items: [
      ...(user.fullAccess ? [{ href: '/settings/team', label: 'Zespół', icon: Users }] : []),
      { href: '/settings/defaults', label: 'Ustawienia', icon: Settings },
      { href: '/settings/pricing', label: 'Ustawienia cen', icon: Percent },
      { href: '/settings/ai', label: 'Generowanie ofert', icon: Sparkles },
      ...(user.fullAccess ? [{ href: '/diagnostics', label: 'Diagnostyka', icon: Activity }] : []),
    ] },
  ];
  const nav = groups.flatMap((g) => g.items);
  const isActive = (href: string) => (href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`));
  const crumb = pathname.startsWith('/products/') ? 'Karta produktu' : pathname === '/offers/archive' ? 'Archiwum' : nav.find((n) => isActive(n.href))?.label ?? 'Panel';

  function choose(a: Account) {
    if (a.id === current?.id || pending) return;
    setTarget(a);
    start(async () => {
      await switchAccount(a.id);
      router.refresh();
    });
  }

  const sidebar = (
    <div className="flex h-full flex-col">
      <Link href="/" className="flex h-14 items-center gap-2.5 border-b border-sidebar-border px-4" onClick={() => setMenuOpen(false)}>
        {/* eslint-disable-next-line @next/next/no-img-element -- mała statyczna ikona */}
        <img src="/logo.png" alt="" className="size-7 rounded-md" />
        <span className="text-[15px] font-semibold tracking-tight text-foreground">Wystawiarka</span>
      </Link>

      <div className="px-3 pt-4">
        <p className="px-2 pb-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Konto Allegro</p>
        <div role="radiogroup" aria-label="Konto Allegro" className="grid grid-cols-2 gap-1 rounded-lg border border-sidebar-border bg-sidebar-accent p-1">
          {accounts.map((a) => {
            const active = a.id === current?.id;
            return (
              <button key={a.id} role="radio" aria-checked={active} onClick={() => choose(a)} disabled={pending}
                className={cn('flex min-w-0 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-[13px] transition-colors',
                  active ? 'bg-card font-medium text-foreground shadow-xs ring-1 ring-sidebar-border' : 'text-muted-foreground hover:text-foreground')}>
                {pending && target?.id === a.id
                  ? <Loader2 className="size-3 animate-spin" />
                  : <span className={cn('size-1.5 shrink-0 rounded-full', ACCOUNT_COLOR[a.code] ?? 'bg-muted-foreground')} aria-hidden />}
                <span className="truncate">{a.name}</span>
              </button>
            );
          })}
          {accounts.length === 0 && <span className="col-span-2 px-2 py-1.5 text-[13px] text-muted-foreground">Brak dostępu do kont</span>}
        </div>
      </div>

      <nav className="flex-1 space-y-5 overflow-y-auto px-3 pt-5" aria-label="Główna nawigacja">
        {groups.map((g) => g.items.length > 0 && (
          <div key={g.label}>
            <p className="px-2 pb-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{g.label}</p>
            <div className="grid gap-0.5">
              {g.items.map((n) => {
                const active = isActive(n.href);
                return (
                  <Link key={n.href} href={n.href} onClick={() => setMenuOpen(false)} aria-current={active ? 'page' : undefined}
                    className={cn('flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[13.5px] transition-colors',
                      active ? 'bg-accent font-medium text-accent-foreground' : 'text-sidebar-foreground hover:bg-sidebar-accent hover:text-foreground')}>
                    <n.icon className={cn('size-4', active ? 'text-primary' : 'text-muted-foreground')} /> {n.label}
                    {n.href === '/alerts' && !!unread && (
                      <span className="ml-auto rounded-full bg-primary px-1.5 py-0.5 text-[11px] leading-none font-medium text-primary-foreground tabular-nums">
                        {unread > 99 ? '99+' : unread}<span className="sr-only"> nieprzeczytanych</span>
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="flex items-center gap-2.5 border-t border-sidebar-border px-4 py-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary text-xs font-semibold text-foreground">
          {(user.email ?? '?').charAt(0).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1 text-xs leading-tight">
          <div className="truncate font-medium text-foreground">{user.email}</div>
          <div className="text-muted-foreground">{ROLE_LABEL[user.role]}</div>
        </div>
        <Link href="/auth/set-password" className="rounded-md p-1.5 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground" aria-label="Zmień hasło" title="Zmień hasło"><KeyRound className="size-4" /></Link>
        <form action={signOut}>
          <button className="rounded-md p-1.5 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground" aria-label="Wyloguj"><LogOut className="size-4" /></button>
        </form>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen md:grid md:grid-cols-[15rem_1fr]">
      <aside className="sticky top-0 hidden h-screen border-r border-sidebar-border bg-sidebar text-sidebar-foreground md:block">{sidebar}</aside>
      {menuOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <button className="absolute inset-0 bg-black/40" aria-label="Zamknij menu" onClick={() => setMenuOpen(false)} />
          <aside className="relative h-full w-64 bg-sidebar text-sidebar-foreground">{sidebar}</aside>
        </div>
      )}
      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-40 flex h-14 items-center gap-3 border-b bg-background/95 px-4 backdrop-blur md:px-8">
          <button className="md:hidden" onClick={() => setMenuOpen((o) => !o)} aria-label="Menu" aria-expanded={menuOpen}>
            {menuOpen ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
          <p className="text-sm text-muted-foreground">
            <span className="hidden sm:inline">{current?.name ?? 'Panel'} / </span><span className="font-medium text-foreground">{crumb}</span>
          </p>
          <span className="ml-auto" />
          {current && (
            <span className="flex items-center gap-2 rounded-full border bg-card px-3 py-1 text-xs font-medium">
              <span className={cn('size-2 rounded-full', ACCOUNT_COLOR[current.code])} aria-hidden />
              Konto: {current.name}
            </span>
          )}
          <Link href="/alerts?state=unread" className="relative rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground" title="Alerty" aria-label={unread ? `Alerty, nieprzeczytane: ${unread}` : 'Alerty'}>
            <Bell className="size-4" />
            {!!unread && <span aria-hidden className="absolute -top-1 -right-1 rounded-full bg-primary px-1 py-0.5 text-[10px] leading-none font-medium text-primary-foreground tabular-nums">{unread > 99 ? '99+' : unread}</span>}
          </Link>
          <ThemeToggle />
          <DeliveryRefresher />
          <ExtensionUpdateDialog />
        </header>
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-8 md:px-8" aria-busy={pending}>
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
