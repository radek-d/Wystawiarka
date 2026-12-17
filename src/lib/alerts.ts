// Alerty konta wyliczane z zapisanych danych (szkice, ceny i terminy dostawy amazon.pl, operacje w Allegro).
import type { Tone } from '@/lib/status';

export type AlertType = 'sync_problem' | 'publish_error' | 'handling_failed' | 'low_margin' | 'manual_price' | 'amazon_price' | 'amazon_unavailable' | 'out_of_stock' | 'amazon_link' | 'back_in_stock' | 'resume_offer' | 'delivery_missing' | 'delivery_long' | 'handling_pending' | 'handling_changed' | 'price_changed' | 'deleted';

export const ALERT_TYPES: Record<AlertType, { label: string; tone: Tone; weight: number }> = {
  sync_problem: { label: 'Problem z synchronizacją Allegro', tone: 'bad', weight: 0 },
  publish_error: { label: 'Błąd publikacji', tone: 'bad', weight: 0 },
  handling_failed: { label: 'Nieudana zmiana czasu wysyłki', tone: 'bad', weight: 0 },
  out_of_stock: { label: 'Produkt niedostępny na Amazonie', tone: 'bad', weight: 0 },
  amazon_link: { label: 'Link Amazon do wymiany', tone: 'bad', weight: 0 },
  back_in_stock: { label: 'Produkt znów dostępny', tone: 'info', weight: 1 },
  resume_offer: { label: 'Produkt dostępny, oferta zakończona', tone: 'info', weight: 1 },
  handling_pending: { label: 'Czas wysyłki do zatwierdzenia', tone: 'warn', weight: 1 },
  low_margin: { label: 'Marża poniżej progu', tone: 'bad', weight: 1 },
  manual_price: { label: 'Cena ustawiona w Allegro', tone: 'warn', weight: 1 },
  amazon_price: { label: 'Zmiana ceny Amazon', tone: 'warn', weight: 1 },
  amazon_unavailable: { label: 'Brak ceny na amazon.pl', tone: 'warn', weight: 1 },
  delivery_missing: { label: 'Brak terminu dostawy', tone: 'warn', weight: 1 },
  delivery_long: { label: 'Długa dostawa z Amazona', tone: 'warn', weight: 2 },
  handling_changed: { label: 'Zmieniono czas wysyłki', tone: 'info', weight: 3 },
  price_changed: { label: 'Zmieniono cenę', tone: 'ok', weight: 3 },
  deleted: { label: 'Oferta usunięta w Allegro', tone: 'neutral', weight: 3 },
};

export type Alert = {
  id: string; type: AlertType; title: string; message: string; at: string;
  offerId: string | null; draftId: string | null;
  /** Wersja zdarzenia: ta sama przy ponownym odczycie tej samej sytuacji, inna przy nowym zdarzeniu (alert znów nieprzeczytany). */
  version: string;
  /** Czy zalogowana osoba przeczytała tę wersję alertu. */
  read: boolean;
  /** Oferta, której cenę można zmienić z alertu, i stan ostatniej propozycji. */
  price?: { offerRowId: string; proposal: { id: string; status: string } | null; /** Cena ustawiona w Allegro, o którą pytamy. */ keep?: number; /** Najniższa cena ,99 spełniająca próg, gdy różni się od obecnej. */ suggested?: number };
  /** Zmiana czasu wysyłki w Allegro czekająca na zatwierdzenie. */
  handling?: { offerRowId: string; from: string; to: string };
  /** Sklep nie podaje terminu dostawy: czas wysyłki do wybrania ręcznie (from: obecny w Allegro, pusty gdy nieznany). */
  manualHandling?: { offerRowId: string; from: string };
  /** Oferta, której link Amazon można podmienić z alertu (id wiersza offers). */
  relink?: string;
  /** Zakończona oferta, którą można wznowić (id wiersza offers). */
  resume?: string;
};

/** offer: numer oferty Allegro (alerty jednej oferty, np. z okienka otwartego przy zamówieniu). */
export type AlertFilter = { type?: string; sort?: string; state?: string; offer?: string };

/** Alert wyliczony z danych, bez stanu odczytu. */
export type RawAlert = Omit<Alert, 'version' | 'read'> & { version?: string };

/** Dokłada stan odczytu: przeczytany jest tylko ten alert, którego zapisana wersja zgadza się z obecną. */
export function withReads(alerts: RawAlert[], reads: { alert_id: string; version: string }[]): Alert[] {
  const seen = new Map(reads.map((r) => [r.alert_id, r.version]));
  return alerts.map((a) => {
    const version = (a.version ?? '').slice(0, 300);
    return { ...a, version, read: seen.get(a.id) === version };
  });
}

/** Wartość filtra typu dla „Wymaga akcji”. */
export const ACTION_FILTER = 'action';
const ACTION_TYPES = new Set<AlertType>(['sync_problem', 'publish_error', 'out_of_stock', 'amazon_link', 'back_in_stock', 'resume_offer', 'handling_pending', 'low_margin', 'manual_price']);

/** Alert czeka na decyzję lub naprawę. Marża z odrzuconą albo właśnie wysyłaną propozycją ma już decyzję. */
export const needsAction = (a: Alert) =>
  (ACTION_TYPES.has(a.type) || !!a.manualHandling) && !(a.type === 'low_margin' && ['rejected', 'sending'].includes(a.price?.proposal?.status ?? ''));

export const ALERT_SORTS: [string, string][] = [['', 'Od najnowszych'], ['oldest', 'Od najstarszych'], ['severity', 'Najważniejsze'], ['name', 'Nazwa produktu A–Z']];

/** Filtr typu i odczytu oraz sortowanie (domyślnie od najnowszych). */
export function filterAlerts(alerts: Alert[], f: AlertFilter): Alert[] {
  const out = alerts.filter((a) => (!f.type || (f.type === ACTION_FILTER ? needsAction(a) : a.type === f.type)) && (f.state !== 'unread' || !a.read) && (f.state !== 'read' || a.read) && (!f.offer || a.offerId === f.offer));
  const newest = (a: Alert, b: Alert) => Date.parse(b.at) - Date.parse(a.at);
  const by: Record<string, (a: Alert, b: Alert) => number> = {
    oldest: (a, b) => -newest(a, b),
    severity: (a, b) => ALERT_TYPES[a.type].weight - ALERT_TYPES[b.type].weight || newest(a, b),
    name: (a, b) => a.title.localeCompare(b.title, 'pl') || newest(a, b),
  };
  return out.sort(by[f.sort ?? ''] ?? newest);
}
