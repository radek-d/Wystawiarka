import type { Metadata } from 'next';
import { getWorkspace } from '@/lib/accounts';
import { DEFAULT_THRESHOLDS, type MarginThreshold } from '@/lib/pricingCalculator';
import { warsawMonth } from '@/lib/pricingSchema';
import { supabaseServer } from '@/lib/supabase';
import { EmptyState } from '@/components/common';
import { GoalForm, PricingForm } from './PricingForm';

export const metadata: Metadata = { title: 'Ustawienia cen' };

const card = 'rounded-2xl border bg-card p-5 shadow-xs';

export default async function PricingPage() {
  const { current, session } = await getWorkspace();
  if (!current) return <EmptyState title="Brak konta Allegro" />;
  const sb = await supabaseServer();
  const [{ data: p }, { data: goal }] = await Promise.all([
    sb.from('pricing_settings').select('thresholds, min_profit_net, delivery_fee_gross, updated_at, profiles:updated_by(full_name, email)').eq('id', 1).maybeSingle(),
    sb.from('monthly_goals').select('new_offers').eq('allegro_account_id', current.id).eq('month', warsawMonth()).maybeSingle(),
  ]);
  if (!p) return <EmptyState title="Nie udało się wczytać ustawień cen">Odśwież stronę za chwilę.</EmptyState>;
  const who = p.profiles as unknown as { full_name: string | null; email: string | null } | null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-4xl font-bold tracking-tight">Ustawienia cen</h1>
        <p className="mt-1 text-muted-foreground">Progi, od których zależą sugerowane ceny i alerty o niskiej marży.</p>
      </div>
      <section className={card} aria-labelledby="pr-h">
        <h2 id="pr-h" className="text-lg font-bold">Marża i zarobek</h2>
        <p className="mb-4 text-sm text-muted-foreground">
          Wspólne dla obu kont. Ostatnia zmiana: {new Date(p.updated_at).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' })}{who && ` · ${who.full_name || who.email}`}
        </p>
        <PricingForm key={p.updated_at} canEdit={session.fullAccess} updatedAt={p.updated_at}
          saved={{ thresholds: (p.thresholds as MarginThreshold[] | null) ?? DEFAULT_THRESHOLDS, minProfitNet: Number(p.min_profit_net), deliveryFeeGross: Number(p.delivery_fee_gross) }} />
      </section>
      <section className={card} aria-labelledby="goal-h">
        <h2 id="goal-h" className="text-lg font-bold">Cel miesiąca — {current.name}</h2>
        <p className="mb-4 text-sm text-muted-foreground">Postęp zobaczysz w Przeglądzie. Cele sprzedaży dojdą razem z modułem zamówień.</p>
        <GoalForm key={current.id} accountId={current.id} accountName={current.name} goal={goal?.new_offers ?? null} canEdit={session.fullAccess} />
      </section>
      <section className={card} aria-labelledby="how-h">
        <h2 id="how-h" className="text-lg font-bold">Jak powstają propozycje cen</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>Wtyczka czyta cenę z Amazona, a Wystawiarka przelicza marżę dla aktualnej ceny Allegro.</li>
          <li>Gdy marża lub zarobek są za niskie, liczy najniższą cenę z końcówką ,99, która spełnia progi.</li>
          <li>Cena w Allegro zmienia się dopiero po zatwierdzeniu w Alertach.</li>
        </ul>
      </section>
    </div>
  );
}
