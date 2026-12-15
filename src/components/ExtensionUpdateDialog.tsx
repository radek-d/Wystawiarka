'use client';
// Okno na każdej stronie panelu, gdy wtyczka w tej przeglądarce jest starsza niż ta do pobrania ze strony
// albo została przeładowana, gdy strona była otwarta (wtedy wystarczy odświeżyć stronę).
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EXTENSION_VERSION, EXTENSION_ZIP_URL } from '@/components/InstallLinks';
import { EXTENSION_GONE_EVENT, installedVersion, isOlderVersion } from '@/lib/extensionBridge';

/** „Później” działa do zamknięcia karty przeglądarki i tylko dla tej wersji. */
const LATER_KEY = `wtyczka-pozniej-${EXTENSION_VERSION}`;

// Wtyczka zgłasza się chwilę po wczytaniu strony.
const subscribe = (onChange: () => void) => {
  window.addEventListener('wystawiarka-extension-ready', onChange);
  return () => window.removeEventListener('wystawiarka-extension-ready', onChange);
};
const outdated = () => {
  const v = installedVersion();
  return v !== null && isOlderVersion(v, EXTENSION_VERSION) && !sessionStorage.getItem(LATER_KEY) ? v : null;
};

export function ExtensionUpdateDialog() {
  const version = useSyncExternalStore(subscribe, outdated, () => null);
  const [closed, setClosed] = useState(false);
  const [reload, setReload] = useState(false);
  useEffect(() => {
    const show = () => setReload(true);
    window.addEventListener(EXTENSION_GONE_EVENT, show);
    return () => window.removeEventListener(EXTENSION_GONE_EVENT, show);
  }, []);
  function later() {
    sessionStorage.setItem(LATER_KEY, '1');
    setClosed(true);
  }
  if (reload) return (
    <Dialog open onOpenChange={(open) => !open && setReload(false)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Wtyczka została przeładowana</DialogTitle>
          <DialogDescription>Odśwież stronę, żeby Wystawiarka znów połączyła się z wtyczką. Niezapisane zmiany zapisz przed odświeżeniem. Inne otwarte karty Wystawiarki też odśwież.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setReload(false)}>Później</Button>
          <Button onClick={() => window.location.reload()}><RefreshCw className="size-4" /> Odśwież stronę</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  return (
    <Dialog open={version !== null && !closed} onOpenChange={(open) => !open && later()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Masz starą wtyczkę. Zainstaluj nową</DialogTitle>
          <DialogDescription>
            Nowa wersja to {EXTENSION_VERSION}{version && version !== '0' ? `, a w tej przeglądarce działa ${version}` : ''}. Ze starą część funkcji może nie działać, na przykład agent szukający produktów.
          </DialogDescription>
        </DialogHeader>
        <ol className="list-decimal space-y-1 pl-5">
          <li>Pobierz ZIP i rozpakuj go do folderu obecnej wtyczki, zamieniając pliki.</li>
          <li>Otwórz <code>chrome://extensions</code> (Opera GX: <code>opera://extensions</code>) i kliknij <b>Odśwież</b> przy wtyczce Galeria Amazon.</li>
          <li>Wróć tutaj i kliknij <b>Gotowe, odśwież stronę</b>.</li>
        </ol>
        <DialogFooter>
          <Button variant="ghost" onClick={later}>Później</Button>
          <Button variant="outline" onClick={() => window.location.reload()}>Gotowe, odśwież stronę</Button>
          <a href={EXTENSION_ZIP_URL} download className={buttonVariants()}><Download className="size-4" /> Pobierz {EXTENSION_VERSION}</a>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
