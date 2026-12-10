import { AppShell } from '@/components/AppShell';
import { getWorkspace } from '@/lib/accounts';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { session, accounts, current } = await getWorkspace();
  if (!session.role) {
    return (
      <main className="mx-auto max-w-md p-8 text-center">
        <h1 className="text-lg font-semibold">Konto nie jest jeszcze w zespole</h1>
        <p className="mt-2 text-sm text-muted-foreground">Poproś szefostwo lub administratora o nadanie roli i dostępu do kont Allegro.</p>
      </main>
    );
  }
  return (
    <AppShell accounts={accounts} current={current}
      user={{ email: session.email, role: session.role, fullAccess: session.fullAccess }}>
      {children}
    </AppShell>
  );
}
