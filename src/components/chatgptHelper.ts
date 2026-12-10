'use client';
// Rozmowa przeglądarki z lokalnym pomocnikiem ChatGPT (tools/chatgpt-helper) na komputerze pracownika.
import { useCallback, useEffect, useState } from 'react';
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

/** Stan pomocnika; odświeża się po powrocie do karty (np. po zalogowaniu w nowej karcie). */
export function useHelperStatus() {
  const [status, setStatus] = useState<HelperStatus>({ state: 'checking' });
  const refresh = useCallback(async () => {
    try {
      const s = await helperFetch<{ connected: boolean; planUsage: boolean; email: string | null; manageUsageUrl: string }>('/status');
      setStatus(s.connected ? { state: 'connected', planUsage: s.planUsage, email: s.email, manageUsageUrl: s.manageUsageUrl } : { state: 'disconnected' });
    } catch (e) {
      setStatus(e instanceof ApiError && e.code === 'ORIGIN_NOT_ALLOWED' ? { state: 'origin_blocked', message: e.message } : { state: 'offline' });
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- pierwszy odczyt stanu zewnętrznego procesu
    refresh();
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh]);
  return { status, refresh };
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
