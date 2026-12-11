'use client';
// Rozmowa przeglądarki z lokalnym pomocnikiem ChatGPT (tools/chatgpt-helper) na komputerze pracownika.
import { useSyncExternalStore } from 'react';
import { ApiError } from '@/lib/clientApi';

export const HELPER_URL = process.env.NEXT_PUBLIC_CHATGPT_HELPER_URL ?? 'http://127.0.0.1:47615';

export type HelperStatus =
  | { state: 'checking' }
  | { state: 'offline' }
  | { state: 'origin_blocked'; message: string } // pomocnik działa, ale nie zna adresu tej Wystawiarki
  | { state: 'connected'; planUsage: boolean; email: string | null; manageUsageUrl: string }
  | { state: 'disconnected' };

async function helperFetch<T>(path: string, init?: RequestInit & { timeout?: number }): Promise<T> {
  const res = await fetch(`${HELPER_URL}${path}`, { ...init, signal: AbortSignal.timeout(init?.timeout ?? 2000) }).catch(() => null);
  if (!res) throw new ApiError('Pomocnik ChatGPT nie odpowiada. Uruchom go poleceniem „npm run chatgpt-helper”.', 'HELPER_OFFLINE');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? `Błąd pomocnika ${res.status}`, data.code, res.status);
  return data as T;
}

const SERVER_SNAPSHOT: HelperStatus = { state: 'checking' };
let cachedStatus: HelperStatus = SERVER_SNAPSHOT;
let inflight: Promise<void> | null = null;
let hasFetched = false;
const listeners = new Set<() => void>();
let focusAttached = false;

function emitStatus() {
  for (const listener of listeners) listener();
}

function refreshHelperStatus(): Promise<void> {
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const s = await helperFetch<{ connected: boolean; planUsage: boolean; email: string | null; manageUsageUrl: string }>('/status');
      cachedStatus = s.connected
        ? { state: 'connected', planUsage: s.planUsage, email: s.email, manageUsageUrl: s.manageUsageUrl }
        : { state: 'disconnected' };
    } catch (e) {
      cachedStatus = e instanceof ApiError && e.code === 'ORIGIN_NOT_ALLOWED'
        ? { state: 'origin_blocked', message: e.message }
        : { state: 'offline' };
    } finally {
      hasFetched = true;
      inflight = null;
      emitStatus();
    }
  })();
  return inflight;
}

const onWindowFocus = () => { void refreshHelperStatus(); };

function subscribeStatus(listener: () => void) {
  listeners.add(listener);
  if (typeof window !== 'undefined' && !focusAttached) {
    focusAttached = true;
    window.addEventListener('focus', onWindowFocus);
  }
  if (typeof window !== 'undefined' && !hasFetched && !inflight) {
    void refreshHelperStatus();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && focusAttached && typeof window !== 'undefined') {
      focusAttached = false;
      window.removeEventListener('focus', onWindowFocus);
    }
  };
}

const getSnapshot = () => cachedStatus;
const getServerSnapshot = () => SERVER_SNAPSHOT;

/** Stan pomocnika współdzielony między wszystkimi komponentami; jeden listener `focus` na okno. */
export function useHelperStatus() {
  const status = useSyncExternalStore(subscribeStatus, getSnapshot, getServerSnapshot);
  return { status, refresh: refreshHelperStatus };
}

export const helperLogout = () => helperFetch('/logout', { method: 'POST' });

/** Logowanie: pomocnik przyjmuje je tylko od dozwolonej strony (POST z Origin), więc obca strona nie przerwie
 *  rozpoczętego logowania. Kartę otwieramy od razu (blokada wyskakujących okien), adres OpenAI wstawiamy po odpowiedzi. */
export async function helperLogin() {
  const w = window.open('about:blank', '_blank');
  try {
    const { url } = await helperFetch<{ url: string }>('/login', { method: 'POST' });
    if (w) { w.opener = null; w.location.href = url; } else window.open(url, '_blank', 'noopener');
  } catch (e) {
    w?.close();
    throw e;
  }
}

export const helperGenerate = (req: { instructions: string; input: string; schema: unknown }) =>
  helperFetch<{ text: string; model: string; usage: { input_tokens: number; output_tokens: number } | null }>('/generate', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req), timeout: 200_000,
  });
