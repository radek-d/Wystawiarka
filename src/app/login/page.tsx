'use client';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { supabaseBrowser } from '@/lib/supabaseBrowser';

function LoginForm() {
  const router = useRouter();
  const next = useSearchParams().get('next') ?? '/';
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    const { error } = await supabaseBrowser().auth.signInWithPassword({
      email: String(f.get('email')),
      password: String(f.get('password')),
    });
    setBusy(false);
    if (error) return setError('Nieprawidłowy e-mail lub hasło.');
    // Tylko ścieżka w tej samej domenie (odrzuca też „/\evil.com”, które przeglądarka czyta jak //evil.com).
    let target: URL | null = null;
    try { target = new URL(next, location.origin); } catch { /* nieprawidłowy adres — wracamy na start */ }
    router.replace(target?.origin === location.origin ? target.pathname + target.search : '/');
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="w-full max-w-sm space-y-4 rounded-xl border bg-background p-6 shadow-sm">
      <div>
        <h1 className="text-xl font-semibold">Wystawiarka</h1>
        <p className="text-sm text-muted-foreground">Zaloguj się kontem zespołu.</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="email">E-mail</Label>
        <Input id="email" name="email" type="email" autoComplete="email" required />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="password">Hasło</Label>
        <Input id="password" name="password" type="password" autoComplete="current-password" required />
      </div>
      {error && <p role="alert" className="text-sm text-bad">{error}</p>}
      <Button type="submit" className="w-full" disabled={busy}>{busy ? 'Logowanie…' : 'Zaloguj'}</Button>
    </form>
  );
}

export default function LoginPage() {
  return (
    <main className="flex flex-1 items-center justify-center p-4">
      <Suspense><LoginForm /></Suspense>
    </main>
  );
}
