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

export function importViaExtension(
  url: string,
  timeoutMs = 25_000,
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
        fail(String(result.error));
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
