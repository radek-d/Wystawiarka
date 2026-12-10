// Zasada ponowień wywołań Allegro (bez zależności, testowalna osobno).

/** Wynik próby: kod HTTP albo błąd sieci / przekroczony czas. */
export type AttemptFailure = number | 'network';

/**
 * Czy ponowić wywołanie po nieudanej próbie `attempt` (liczonej od 0).
 * POST nie jest idempotentny: po błędzie sieci, przekroczonym czasie lub 5xx Allegro mogło go już wykonać, więc ponawiamy
 * go tylko przy 429 (żądanie odrzucone przed wykonaniem). Niepewny wynik uzgadnia wywołujący (ścieżka UNCERTAIN).
 * `idempotent` oznacza POST bez skutków ubocznych (np. podgląd prowizji), który wolno ponawiać jak GET.
 */
export function shouldRetry(method: string, failure: AttemptFailure, attempt: number, idempotent = false): boolean {
  const safe = idempotent || method.toUpperCase() !== 'POST';
  if (failure === 'network') return safe && attempt < 2;
  if (failure === 429) return attempt < 3;
  return failure >= 500 && safe && attempt < 3;
}
