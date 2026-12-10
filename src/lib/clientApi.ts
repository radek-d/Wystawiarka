// Wywołania endpointów aplikacji z przeglądarki: zwraca JSON albo rzuca błąd z komunikatem serwera.
export class ApiError extends Error {
  constructor(message: string, public code?: string, public status?: number) {
    super(message);
  }
}

export async function api<T = unknown>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const res = await fetch(path, {
    ...rest,
    method: rest.method ?? (json !== undefined ? 'POST' : 'GET'),
    headers: json !== undefined ? { 'Content-Type': 'application/json', ...rest.headers } : rest.headers,
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  }).catch(() => null);
  if (!res) throw new ApiError('Brak połączenia z serwerem', 'NETWORK');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? `Błąd ${res.status}`, data.code, res.status);
  return data as T;
}
