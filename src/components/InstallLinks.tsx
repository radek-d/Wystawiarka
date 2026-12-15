'use client';

import { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { version } from '../../extension/manifest.json';

// Pliki tworzy tools/build-downloads.mjs przy każdym buildzie, więc są zawsze w wersji tej strony.
export const EXTENSION_ZIP_URL = '/wystawiarka-wtyczka.zip';
export const EXTENSION_VERSION = version;
const INSTALL_COMMAND = 'irm https://wystawiarka.vercel.app/install.ps1 | iex';

/** Linki do instalacji wtyczki Galeria Amazon (sama wtyczka) i pomocnika ChatGPT (jedno polecenie). */
export function InstallLinks() {
  const [copied, setCopied] = useState(false);
  return (
    <section id="instalacja" className="space-y-4 rounded-xl border bg-background p-4" aria-labelledby="install-h">
      <h2 id="install-h" className="font-medium">Instalacja wtyczki i pomocnika</h2>

      <div className="space-y-2">
        <h3 className="text-sm font-medium">1. Wtyczka Galeria Amazon (sama wtyczka)</h3>
        <p className="text-sm text-muted-foreground">Potrzebna do odczytu kart amazon.pl, wariantów i terminów dostawy.</p>
        <a href={EXTENSION_ZIP_URL} download className={buttonVariants({ variant: 'default', size: 'sm' })}>
          <Download className="size-4" /> Pobierz wtyczkę {version} (ZIP)
        </a>
        <ol className="list-decimal space-y-0.5 pl-5 text-sm">
          <li>Rozpakuj ZIP do stałego folderu, np. <code>Dokumenty\Wystawiarka-wtyczka</code> (nie usuwaj go potem).</li>
          <li>Otwórz <code>chrome://extensions</code> (Opera GX: <code>opera://extensions</code>) i włącz <b>Tryb dewelopera</b>.</li>
          <li>Kliknij <b>Załaduj rozpakowane</b> i wybierz rozpakowany folder.</li>
          <li>Dla agenta szukającego produktów: przy wtyczce kliknij <b>Szczegóły</b> i włącz <b>Zezwalaj w trybie incognito</b> (Opera GX: <b>Zezwól w trybie prywatnym</b>).</li>
          <li>Odśwież Wystawiarkę. W Szkicach pojawi się „Wtyczka aktywna”.</li>
        </ol>
        <p className="text-xs text-muted-foreground">Aktualizacja: pobierz ZIP ponownie, rozpakuj do tego samego folderu i kliknij „Odśwież” przy wtyczce.</p>
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-medium">2. Wtyczka + pomocnik ChatGPT jednym poleceniem (Windows)</h3>
        <p className="text-sm text-muted-foreground">Instaluje wszystko, czego potrzeba: pomocnika ChatGPT (uruchamia się razem z Windows) i wtyczkę. Kliknij prawym przyciskiem na Start → Terminal, wklej polecenie i naciśnij Enter:</p>
        <div className="flex flex-wrap items-center gap-2">
          <code className="min-w-0 flex-1 overflow-x-auto rounded-md border bg-muted px-2 py-1.5 text-xs whitespace-nowrap">{INSTALL_COMMAND}</code>
          <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard.writeText(INSTALL_COMMAND).then(() => setCopied(true)); }}>
            {copied ? <Check className="size-4" /> : <Copy className="size-4" />} {copied ? 'Skopiowano' : 'Kopiuj'}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Aktualizacja to ponowne wklejenie tego polecenia i „Odśwież” przy wtyczce. Gdy polecenie nie działa: <a href="/wystawiarka-pomocnik.zip" download className="underline">pobierz pomocnika i wtyczkę (ZIP)</a>, instrukcja jest w środku.
        </p>
      </div>
    </section>
  );
}
