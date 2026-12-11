'use client';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { supabaseBrowser } from '@/lib/supabaseBrowser';

function LoginForm() {
  const router = useRouter();
  const next = useSearchParams().get('next') ?? '/';
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState<string | null>(null);

  // Link z zaproszenia/resetu, który Supabase odesłał na stronę główną (adres spoza listy Redirect URLs), trafia tu przez
  // przekierowanie na /login — z tokenami w # albo z błędem. Przekazujemy go do ustawienia hasła zamiast go gubić.
  useEffect(() => {
    const h = new URLSearchParams(window.location.hash.slice(1));
    if (h.get('access_token')) { window.location.replace(`/auth/set-password${window.location.hash}`); return; }
    if (h.get('error_code') || h.get('error')) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- jednorazowy odczyt błędu z adresu
      setError('Link z e-maila wygasł albo został już użyty. Wpisz e-mail i kliknij „Nie pamiętasz hasła?”, aby dostać nowy.');
    }
  }, []);

  async function forgot() {
    const email = (document.getElementById('email') as HTMLInputElement | null)?.value.trim();
    if (!email) return setError('Wpisz e-mail, a wyślemy link do ustawienia hasła.');
    setBusy(true); setError(null); setInfo(null);
    const { error } = await supabaseBrowser().auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/auth/set-password` });
    setBusy(false);
    if (error?.status === 429) return setError('Za dużo e-maili w krótkim czasie. Spróbuj za godzinę albo poproś szefostwo o pomoc.');
    if (error) return setError('Nie udało się wysłać linku. Spróbuj ponownie.');
    setInfo('Jeśli konto istnieje, wysłaliśmy e-mail z linkiem do ustawienia hasła. Otwórz najnowszy e-mail.');
  }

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
      <div className="flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- mała statyczna ikona */}
        <img src="/logo.png" alt="" className="size-10 rounded-lg" />
        <div>
          <h1 className="text-xl font-semibold">Wystawiarka</h1>
          <p className="text-sm text-muted-foreground">Zaloguj się kontem zespołu.</p>
        </div>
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
      {info && <p role="status" className="text-sm text-ok">{info}</p>}
      <Button type="submit" className="w-full" disabled={busy}>{busy ? 'Chwileczkę…' : 'Zaloguj'}</Button>
      <Button type="button" variant="link" className="w-full" disabled={busy} onClick={forgot}>Nie pamiętasz hasła? Wyślij link</Button>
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
