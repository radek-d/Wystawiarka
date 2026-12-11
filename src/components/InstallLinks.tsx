'use client';

import { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';

const REPO = 'https://github.com/radek-d/Wystawiarka-pomocnik';
export const EXTENSION_ZIP_URL = `${REPO}/releases/latest/download/wystawiarka-wtyczka.zip`;
const INSTALL_COMMAND = 'irm https://raw.githubusercontent.com/radek-d/Wystawiarka-pomocnik/main/install.ps1 | iex';

/** Linki do instalacji wtyczki Galeria Amazon (sama wtyczka) i pomocnika ChatGPT (jedno polecenie). */
export function InstallLinks() {
  const [copied, setCopied] = useState(false);
  return (
    <section id="instalacja" className="space-y-4 rounded-xl border bg-background p-4" aria-labelledby="install-h">
      <h2 id="install-h" className="font-medium">Instalacja wtyczki i pomocnika</h2>

      <div className="space-y-2">
        <h3 className="text-sm font-medium">1. Wtyczka Galeria Amazon (sama wtyczka)</h3>
        <p className="text-sm text-muted-foreground">Potrzebna do odczytu kart amazon.pl, wariantów i terminów dostawy.</p>
        <a href={EXTENSION_ZIP_URL} className={buttonVariants({ variant: 'default', size: 'sm' })}>
          <Download className="size-4" /> Pobierz wtyczkę (ZIP)
        </a>
        <ol className="list-decimal space-y-0.5 pl-5 text-sm">
          <li>Rozpakuj ZIP do stałego folderu, np. <code>Dokumenty\Wystawiarka-wtyczka</code> (nie usuwaj go potem).</li>
          <li>Otwórz <code>chrome://extensions</code> (Opera GX: <code>opera://extensions</code>) i włącz <b>Tryb dewelopera</b>.</li>
          <li>Kliknij <b>Załaduj rozpakowane</b> i wybierz rozpakowany folder.</li>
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
          Pełna instrukcja: <a href={`${REPO}#readme`} target="_blank" rel="noreferrer" className="underline">github.com/radek-d/Wystawiarka-pomocnik</a>
        </p>
      </div>
    </section>
  );
}
