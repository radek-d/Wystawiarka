'use client';
// Import asortymentu konta z Allegro, szybka edycja oraz usunięcie oferty (z oknem potwierdzenia opisującym skutek w Allegro).
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Download, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/common';
import { api, ApiError } from '@/lib/clientApi';
import { readOfferAmazonNow } from '@/components/DeliveryRefresher';
import { PriceButton } from '@/components/PriceChange';
import { isExtensionWorking } from '@/lib/extensionBridge';
import { editOffer, loadOfferForEdit, removeOffer, type EditLoad, type OfferValues, type PriceMargin } from './actions';

export function ImportButton({ accountId, accountName }: { accountId: string; accountName: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button size="lg" variant="outline" disabled={busy} onClick={async () => {
      setBusy(true);
      try {
        const r = await api<{ imported: number; total: number }>('/api/allegro/import', { json: { account: accountId } });
        toast.success(`Zaimportowano ${r.imported} ofert z konta ${accountName}`);
        router.refresh();
      } catch (e) {
        toast.error(e instanceof ApiError ? e.message : 'Nie udało się zaimportować asortymentu');
      } finally {
        setBusy(false);
      }
    }}>
      <Download className="size-4" /> {busy ? 'Importowanie…' : `Importuj asortyment ${accountName}`}
    </Button>
  );
}

const EFFECT: Record<string, string> = {
  INACTIVE: 'Oferta jest nieaktywna — zostanie usunięta w Allegro na stałe.',
  ACTIVE: 'Oferta jest aktywna — zostanie zakończona w Allegro (kupujący przestaną ją widzieć).',
  ACTIVATING: 'Oferta jest w trakcie aktywacji — zostanie zakończona w Allegro.',
};

export function RemoveOfferButton({ id, offerId, title, status, accountName, legacy }: { id: string; offerId: string; title: string; status: string | null; accountName: string; legacy: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [consent, setConsent] = useState(false);
  const effect = EFFECT[status ?? ''] ?? 'Oferta jest już zakończona — w Allegro nic się nie zmieni.';
  return (
    <>
      <Button size="sm" variant="ghost" className="text-bad" onClick={() => setOpen(true)}>Usuń</Button>
      <ConfirmDialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) setConsent(false); }} title="Usunąć ofertę?" destructive
        description={`${title} · AL ${offerId} · konto ${accountName}`}
        confirmLabel={status === 'INACTIVE' ? 'Usuń w Allegro' : status === 'ACTIVE' || status === 'ACTIVATING' ? 'Zakończ w Allegro' : 'Usuń z rejestru'}
        onConfirm={async () => {
          if (legacy && !consent) return 'Zaznacz zgodę na zmianę starej oferty.';
          const r = await removeOffer(id, status, legacy && consent);
          if (!r.ok) {
            if (r.status !== undefined) router.refresh();
            return r.error ?? 'Nie udało się usunąć oferty';
          }
          toast.success(r.message ?? 'Usunięto ofertę');
          router.refresh();
          return null;
        }}>
        <p>{effect}</p>
        {legacy && (
          <label className="flex items-start gap-2 rounded border border-bad/40 p-2">
            <input type="checkbox" className="mt-1" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            <span>To <b>stara oferta spoza Wystawiarki</b> (z importu asortymentu). Wyrażam zgodę na jej zmianę w Allegro.</span>
          </label>
        )}
        <p className="text-muted-foreground">Wpis zniknie z rejestru ofert. Zostanie zachowany w archiwum razem z historią i powiązaniem z Amazon.</p>
      </ConfirmDialog>
    </>
  );
}

/** Szybka edycja: tytuł, cena i liczba sztuk w Allegro oraz link Amazon; stary asortyment wymaga zaznaczenia zgody. */
export function EditOfferButton({ id, offerId, title, accountName, ended }: { id: string; offerId: string; title: string; accountName: string; ended: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [load, setLoad] = useState<EditLoad | null>(null);
  const [form, setForm] = useState({ title: '', price: '', stock: '', amazonUrl: '' });
  const [expected, setExpected] = useState<OfferValues | null>(null);
  const [below, setBelow] = useState<PriceMargin | null>(null);
  const [acceptBelow, setAcceptBelow] = useState(false);
  const [legacyConsent, setLegacyConsent] = useState(false);
  const [askPrice, setAskPrice] = useState(false);

  const fill = (v: OfferValues | undefined, amazonUrl: string | null | undefined) => {
    setExpected(v ?? null);
    setBelow(null);
    setAcceptBelow(false);
    setLegacyConsent(false);
    setForm({ title: v?.title ?? '', price: v ? v.price.toFixed(2) : '', stock: v ? String(v.stock) : '', amazonUrl: amazonUrl ?? '' });
  };
  const openDialog = async () => {
    setOpen(true);
    setAskPrice(false);
    setLoad(null);
    const r = await loadOfferForEdit(id);
    setLoad(r);
    fill(r.values, r.amazonUrl);
  };
  const values: OfferValues | undefined = expected ? { title: form.title.trim(), price: Number(form.price.replace(',', '.')), stock: Number(form.stock) } : undefined;
  const changes = expected && values ? [
    values.title !== expected.title && ['Tytuł', expected.title, values.title],
    Math.abs(values.price - expected.price) >= 0.005 && ['Cena', `${expected.price.toFixed(2)} zł`, `${values.price.toFixed(2)} zł`],
    values.stock !== expected.stock && ['Liczba sztuk', String(expected.stock), String(values.stock)],
  ].filter(Boolean) as string[][] : [];
  const field = 'mt-1 h-8 w-full rounded-lg border border-input bg-background px-2 text-sm disabled:opacity-60';

  return (
    <>
      <Button size="sm" variant="outline" onClick={openDialog}>Edytuj</Button>
      {askPrice && <PriceButton offerId={id} variant="outline" openWithSuggestion />}
      <ConfirmDialog open={open} onOpenChange={setOpen} title="Edytuj ofertę" description={`${title} · AL ${offerId} · konto ${accountName}`}
        confirmLabel={changes.length ? `Zapisz i wyślij do Allegro (${accountName})` : 'Zapisz'}
        onConfirm={async () => {
          if (!load?.ok) return load?.error ?? 'Oferta jeszcze się wczytuje';
          if (load.legacy && changes.length && !legacyConsent) return 'Zaznacz zgodę na zmianę starej oferty.';
          const r = await editOffer(id, { amazonUrl: form.amazonUrl || null, values, expected: expected ?? undefined, acceptBelowThreshold: acceptBelow, legacyConsent });
          if (r.belowThreshold && r.margin) {
            setBelow(r.margin);
            return 'Cena jest poniżej progu marży — sprawdź wyliczenie i potwierdź, jeśli to świadoma decyzja.';
          }
          if (!r.ok) {
            if (r.current) fill(r.current, form.amazonUrl);
            return r.error ?? 'Nie udało się zapisać';
          }
          toast.success(r.message ?? 'Zapisano');
          router.refresh();
          // Nowy link: od razu odczytujemy cenę z amazon.pl przez wtyczkę (w tle, okno już się zamyka).
          if (form.amazonUrl.trim() && form.amazonUrl.trim() !== (load.amazonUrl ?? '')) {
            void readOfferAmazonNow(id, form.amazonUrl.trim()).then((x) => {
              (x.ok ? toast.success : toast.warning)(x.message);
              // Stara, niezakończona oferta: od razu pokazujemy wyliczoną cenę do zatwierdzenia (chyba że cenę zmieniono w tym samym zapisie).
              if (x.ok && load.legacy && !ended && !changes.length) setAskPrice(true);
              router.refresh();
            });
          }
          return null;
        }}>
        {!load && <p className="text-muted-foreground">Wczytywanie aktualnych danych z Allegro…</p>}
        {load && !load.ok && <p className="text-bad">{load.error}</p>}
        {load?.ok && (
          <div className="space-y-3">
            {!load.values ? (
              <p className="rounded border border-warn/40 p-2">Nie udało się wczytać tej oferty z Allegro ({load.error}). Możesz teraz zmienić tylko link Amazon.</p>
            ) : (
              <>
                <label className="block">Tytuł ({form.title.trim().length}/75)
                  <input className={field} maxLength={75} disabled={!load.fullAccess} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <label className="block">Cena (zł)
                    <input className={field} inputMode="decimal" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
                  </label>
                  <label className="block">Liczba sztuk
                    <input className={field} inputMode="numeric" disabled={!load.fullAccess} value={form.stock} onChange={(e) => setForm({ ...form, stock: e.target.value })} />
                  </label>
                </div>
                {!load.fullAccess && <p className="text-xs text-muted-foreground">Tytuł i liczbę sztuk zmienia szefostwo lub administrator.</p>}
              </>
            )}
            <label className="block">Link do produktu (Amazon, Empik, Media Expert, Allegro lub inny sklep)
              <input className={field} placeholder="https://…" value={form.amazonUrl} onChange={(e) => setForm({ ...form, amazonUrl: e.target.value })} />
              {load.legacy && <span className="text-xs text-muted-foreground">Z linkiem Wystawiarka wylicza cenę i czas wysyłki tej oferty ze sklepu. Zmiany w Allegro zatwierdzasz w Alertach.</span>}
            </label>
            {changes.length > 0 && (
              <div className="rounded border p-2">
                <p className="font-medium">Zmiany w Allegro na koncie {accountName}:</p>
                <ul className="mt-1 space-y-1">{changes.map(([k, a, b]) => <li key={k}><b>{k}:</b> {a} → {b}</li>)}</ul>
              </div>
            )}
            {load.legacy && changes.length > 0 && (
              <label className="flex items-start gap-2 rounded border border-bad/40 p-2">
                <input type="checkbox" className="mt-1" checked={legacyConsent} onChange={(e) => setLegacyConsent(e.target.checked)} />
                <span>To <b>stara oferta spoza Wystawiarki</b>. Wyrażam zgodę na jej zmianę w Allegro. Bez odczytanej ceny z Amazon marża nie jest sprawdzana.</span>
              </label>
            )}
            {below && Math.abs(below.priceGross - (values?.price ?? 0)) < 0.005 && (
              <div className="rounded border border-bad/40 p-2">
                <p>Przy cenie {below.priceGross.toFixed(2)} zł: zarobek na czysto {below.profitNet.toFixed(2)} zł, marża {below.marginPct?.toFixed(2) ?? '—'}%
                  (wymagane {below.requiredMarginPct}% i co najmniej {below.minProfitNet} zł; koszt {below.purchaseGross.toFixed(2)} zł, prowizja {below.commissionGross.toFixed(2)} zł).</p>
                <label className="mt-1 flex items-center gap-2">
                  <input type="checkbox" checked={acceptBelow} onChange={(e) => setAcceptBelow(e.target.checked)} /> Potwierdzam cenę poniżej progu
                </label>
              </div>
            )}
          </div>
        )}
      </ConfirmDialog>
    </>
  );
}

/** Ręczny odczyt ceny z amazon.pl dla oferty z linkiem (przez wtyczkę). */
export function ReadAmazonButton({ id, url }: { id: string; url: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button type="button" className="ml-1 inline-flex align-middle text-muted-foreground hover:text-foreground disabled:opacity-50" disabled={busy}
      title="Odczytaj cenę i dostawę z amazon.pl teraz" aria-label="Odczytaj cenę i dostawę z amazon.pl teraz"
      onClick={async () => {
        setBusy(true);
        const x = await readOfferAmazonNow(id, url);
        (x.ok ? toast.success : toast.warning)(x.message);
        setBusy(false);
        router.refresh();
      }}>
      <RefreshCw className={busy ? 'size-3.5 animate-spin' : 'size-3.5'} />
    </button>
  );
}

/** Ręczne odświeżenie cen i dostaw z amazon.pl dla wszystkich ofert konta z linkiem (przez wtyczkę, po kolei, z postępem). */
export function RefreshAmazonButton({ accountId, accountName }: { accountId: string; accountName: string }) {
  const router = useRouter();
  const [progress, setProgress] = useState<string | null>(null);
  return (
    <Button size="lg" variant="outline" disabled={progress !== null} title={`Odczytaj teraz ceny i dostawy z amazon.pl dla ofert z linkiem na koncie ${accountName}. Zmiany ceny i czasu wysyłki zatwierdzasz w Alertach`}
      onClick={async () => {
        setProgress('Szukam ofert…');
        try {
          // Najpierw wtyczka: pobranie listy oznacza oferty jako sprawdzone na 2 godziny.
          if (!(await isExtensionWorking())) { toast.warning('Brak działającej wtyczki Galeria Amazon. Włącz ją i odśwież stronę (F5).'); return; }
          const { offers } = await api<{ offers: { offerId: string; url: string }[] }>(`/api/amazon/refresh?account=${accountId}&force=1`);
          if (!offers.length) { toast.info('Żadna oferta na tym koncie nie ma linku amazon.pl.'); return; }
          let ok = 0, changed = 0, failed = 0;
          for (const [i, item] of offers.entries()) {
            setProgress(`${i + 1}/${offers.length}`);
            const x = await readOfferAmazonNow(item.offerId, item.url);
            if (x.handling?.startsWith('do zatwierdzenia')) changed += 1;
            else if (x.handling?.startsWith('błąd')) failed += 1;
            if (x.ok) ok += 1;
            else if (x.noExtension) { toast.warning(x.message); return; }
          }
          (ok === offers.length && !failed ? toast.success : toast.warning)(`Odczytano ceny ${ok} z ${offers.length} ofert. Czas wysyłki do zatwierdzenia w Alertach: ${changed}${failed ? `, błąd w ${failed}` : ''}.${ok < offers.length || failed ? ' Szczegóły w Alertach.' : ''}`);
        } catch (e) {
          toast.error(e instanceof ApiError ? e.message : 'Nie udało się odświeżyć cen');
        } finally {
          setProgress(null);
          router.refresh();
        }
      }}>
      <RefreshCw className={progress ? 'size-4 animate-spin' : 'size-4'} /> {progress ? `Odświeżanie ${progress}` : 'Odśwież ceny i dostawy Amazon'}
    </Button>
  );
}
