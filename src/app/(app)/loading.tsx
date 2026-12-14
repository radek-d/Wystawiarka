import { Skeleton } from '@/components/ui/skeleton';

/** Pokazywany od razu po kliknięciu w menu, zanim serwer odda stronę. */
export default function Loading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Wczytywanie">
      <Skeleton className="h-10 w-64" />
      <Skeleton className="h-4 w-96 max-w-full" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-24" />)}
      </div>
      <Skeleton className="h-96" />
    </div>
  );
}
