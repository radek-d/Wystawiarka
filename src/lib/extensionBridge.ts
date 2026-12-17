import type { z } from 'zod';
import { ExtensionAmazonPayloadSchema } from './amazonSource';

export type ExtensionAmazonPayload = z.infer<typeof ExtensionAmazonPayloadSchema>;

function makeRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function isExtensionReady(): boolean {
  return (
    typeof document !== 'undefined' &&
    document.documentElement?.dataset?.wystawiarkaExtension === 'ready'
  );
}

export function pingExtension(timeoutMs = 1500): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);

  return new Promise((resolve) => {
    const id = makeRequestId();
    let settled = false;

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      resolve(ok);
    };

    const onMessage = (event: MessageEvent) => {
      if (
        event.source !== window ||
        event.origin !== window.location.origin ||
        event.data?.type !== 'wystawiarka-amazon-pong' ||
        event.data?.id !== id
      ) {
        return;
      }
      finish(Boolean(event.data.ok ?? true));
    };

    const timer = setTimeout(() => finish(false), timeoutMs);
    window.addEventListener('message', onMessage);
    window.postMessage({ type: 'wystawiarka-amazon-ping', id }, window.location.origin);
  });
}

/** Po aktualizacji lub „Odśwież” wtyczki otwarta wcześniej strona nadal rozmawia z jej starą, odciętą kopią. Pomaga tylko odświeżenie strony. */
export const EXTENSION_GONE = 'Wtyczka została przeładowana. Odśwież tę stronę (F5) i spróbuj ponownie.';
export const EXTENSION_GONE_EVENT = 'wystawiarka-extension-gone';

/** Błąd z wtyczki. Odcięta kopia (w każdej wersji) zgłasza „…jest niedostępna”; wtedy panel prosi o odświeżenie strony. */
function extensionError(raw: unknown): string {
  const text = String(raw);
  if (!text.startsWith('Wtyczka Galeria Amazon jest niedostępna')) return text;
  window.dispatchEvent(new Event(EXTENSION_GONE_EVENT));
  return EXTENSION_GONE;
}

/** Czy wtyczka naprawdę odpowiada. Pusty link odrzuca od razu, bez otwierania karty, a odcięta kopia zgłasza brak połączenia. */
export async function isExtensionWorking(): Promise<boolean> {
  if (!(isExtensionReady() || (await pingExtension(2000)))) return false;
  return importViaExtension('', 5000).then(() => true, (e: Error) => e.message !== EXTENSION_GONE);
}

/** Wersja wtyczki w tej przeglądarce. „0” to wersja sprzed 2.10.1, która jej nie podaje, a null to brak wtyczki. */
export const installedVersion = (): string | null => (isExtensionReady() ? document.documentElement.dataset.wystawiarkaVersion ?? '0' : null);

/** „2.9.2” jest starsze niż „2.10.0” (porównanie liczb, nie tekstu). */
export function isOlderVersion(installed: string, current: string): boolean {
  const [a, b] = [installed, current].map((v) => v.split('.').map(Number));
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0);
  return false;
}

/** Czy wtyczka w tej przeglądarce ma już agenta (od wersji 2.10). */
export const isAgentReady = () => typeof document !== 'undefined' && document.documentElement?.dataset?.wystawiarkaAgent === 'ready';

/** Polecenie dla agenta we wtyczce: odczyt strony w oknie prywatnym albo zamknięcie tego okna. Zwraca surową odpowiedź. */
export function agentRequest(op: 'read' | 'end', url?: string, timeoutMs = 45_000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const id = makeRequestId();
    const finish = (done: () => void) => {
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      done();
    };
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin || event.data?.type !== 'wystawiarka-agent-response' || event.data?.id !== id) return;
      const result = event.data.result;
      finish(() => (result?.error ? reject(new Error(extensionError(result.error))) : resolve(result)));
    };
    const timer = setTimeout(() => finish(() => reject(new Error('Wtyczka nie odpowiedziała na czas.'))), timeoutMs);
    window.addEventListener('message', onMessage);
    window.postMessage({ type: 'wystawiarka-agent-request', id, op, url }, window.location.origin);
  });
}

function normalizePhotosField(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw
    .map((item) => {
      if (typeof item === 'string') return item;
      if (item && typeof item === 'object') {
        const obj = item as { candidates?: unknown; preview?: unknown };
        if (Array.isArray(obj.candidates) && typeof obj.candidates[0] === 'string') {
          return obj.candidates[0];
        }
        if (typeof obj.preview === 'string') return obj.preview;
      }
      return null;
    })
    .filter((u): u is string => typeof u === 'string' && u.length > 0);
}

/** Wtyczka czyta strony po kolei (jedna do ok. 24 s), a kolejka szkiców prosi o 4 naraz, więc limit obejmuje też czekanie na swoją kolej. */
export function importViaExtension(
  url: string,
  timeoutMs = 100_000,
): Promise<ExtensionAmazonPayload> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Mostek wtyczki jest dostępny tylko w przeglądarce.'));
  }

  return new Promise((resolve, reject) => {
    const id = makeRequestId();
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
    };

    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(message));
    };

    const succeed = (payload: ExtensionAmazonPayload) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(payload);
    };

    const onMessage = (event: MessageEvent) => {
      if (
        event.source !== window ||
        event.origin !== window.location.origin ||
        event.data?.type !== 'wystawiarka-amazon-result' ||
        event.data?.id !== id
      ) {
        return;
      }
      const result = event.data.result;
      if (!result || typeof result !== 'object') {
        fail('Wtyczka zwróciła pustą odpowiedź.');
        return;
      }
      if ('error' in result && result.error) {
        fail(extensionError(result.error));
        return;
      }
      const candidate = {
        ...result,
        ...(result.photos !== undefined ? { photos: normalizePhotosField(result.photos) } : {}),
      };
      const parsed = ExtensionAmazonPayloadSchema.safeParse(candidate);
      if (!parsed.success) {
        fail('Wtyczka zwróciła nieprawidłowe dane produktu Amazon.');
        return;
      }
      succeed(parsed.data);
    };

    const timer = setTimeout(
      () => fail('Przekroczono czas oczekiwania na odpowiedź wtyczki Galeria Amazon.'),
      timeoutMs,
    );
    window.addEventListener('message', onMessage);
    window.postMessage({ type: 'wystawiarka-amazon-import', id, url }, window.location.origin);
  });
}
