/**
 * Zwraca znormalizowany adres URL wyłącznie dla protokołu `https:` bez poświadczeń (`user:pass@`),
 * w przeciwnym razie `null` (odrzuca `javascript:`, `data:`, `http:`, puste i błędne ciągi).
 */
export function safeHttpsUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const u = new URL(trimmed);
    return u.protocol === 'https:' && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
}
