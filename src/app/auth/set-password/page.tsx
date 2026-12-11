'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { supabaseBrowser } from '@/lib/supabaseBrowser';

// Link z zaproszenia (lub resetu hasła) prowadzi tutaj z tokenami w części # adresu.
export default function SetPasswordPage() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const p = new URLSearchParams(window.location.hash.slice(1));
    const access_token = p.get('access_token');
    const refresh_token = p.get('refresh_token');
    const sb = supabaseBrowser();
    (async () => {
      if (access_token && refresh_token) {
        const { error } = await sb.auth.setSession({ access_token, refresh_token });
        window.history.replaceState(null, '', window.location.pathname);
        if (error) return setError('Link wygasł. Na stronie logowania kliknij „Nie pamiętasz hasła?”, aby dostać nowy.');
      }
      // Link z „Nie pamiętasz hasła?” (PKCE) wraca z ?code=…; klient wymienia go na sesję przy starcie, my tylko czyścimy adres.
      if (new URLSearchParams(window.location.search).has('code')) window.history.replaceState(null, '', window.location.pathname);
      const { data } = await sb.auth.getUser();
      if (!data.user) return setError('Link wygasł lub jest nieprawidłowy. Na stronie logowania kliknij „Nie pamiętasz hasła?”, aby dostać nowy.');
      setReady(true);
    })();
  }, []);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const password = String(f.get('password'));
    if (password.length < 10) return setError('Hasło musi mieć co najmniej 10 znaków.');
    if (password !== String(f.get('confirm'))) return setError('Hasła się różnią.');
    setBusy(true);
    const { error } = await supabaseBrowser().auth.updateUser({ password });
    setBusy(false);
    if (error) {
      const why = error.code === 'same_password' ? 'To hasło jest takie samo jak obecne — wpisz inne.'
        : error.code === 'weak_password' ? 'Hasło jest za słabe — użyj dłuższego, z literami i cyframi.'
        : error.code === 'session_not_found' || error.status === 401 ? 'Sesja wygasła. Otwórz link z e-maila jeszcze raz.'
        : `Nie udało się zapisać hasła: ${error.message}`;
      return setError(why);
    }
    router.replace('/');
    router.refresh();
  }

  return (
    <main className="flex flex-1 items-center justify-center p-4">
      <form onSubmit={onSubmit} className="w-full max-w-sm space-y-4 rounded-xl border bg-background p-6 shadow-sm">
        <h1 className="text-xl font-semibold">Ustaw hasło</h1>
        <p className="text-sm text-muted-foreground">Po zapisaniu logujesz się e-mailem i tym hasłem.</p>
        <div className="space-y-1.5">
          <Label htmlFor="password">Nowe hasło (min. 10 znaków)</Label>
          <Input id="password" name="password" type="password" autoComplete="new-password" required disabled={!ready} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="confirm">Powtórz hasło</Label>
          <Input id="confirm" name="confirm" type="password" autoComplete="new-password" required disabled={!ready} />
        </div>
        {error && <p role="alert" className="text-sm text-bad">{error}</p>}
        <Button type="submit" className="w-full" disabled={!ready || busy}>{busy ? 'Zapisywanie…' : 'Zapisz hasło'}</Button>
      </form>
    </main>
  );
}
