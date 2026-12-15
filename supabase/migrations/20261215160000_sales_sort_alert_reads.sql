-- Sortowanie ofert po sprzedaży na całym koncie, szybsze wyszukiwanie i stan odczytu alertów osobno dla każdej osoby.

-- 1. Sztuki sprzedane w ostatnich 30 dniach według Allegro (GET /sale/offers, stock.sold) i czas ich odczytu dla konta.
alter table public.offers add column sold_30d integer not null default 0;
alter table public.allegro_sync_state add column sold_read_at timestamptz;
create index offers_account_sold_idx on public.offers (allegro_account_id, sold_30d desc, offer_no desc) where archived_at is null;

-- 2. Konta użytkownika liczone raz na zapytanie zamiast funkcji wywoływanej dla każdego z kilkunastu tysięcy wierszy.
create function private.my_account_ids() returns setof uuid
language sql stable security definer set search_path to '' as $$
  select a.allegro_account_id from public.account_access a
  join public.team_memberships m on m.user_id = a.user_id
  where a.user_id = (select auth.uid())
$$;
revoke all on function private.my_account_ids() from public;
grant execute on function private.my_account_ids() to authenticated;
alter policy offers_read on public.offers using (allegro_account_id in (select private.my_account_ids()));
alter policy drafts_read on public.drafts using (allegro_account_id in (select private.my_account_ids()));
alter policy draft_delivery_read on public.draft_delivery using (allegro_account_id in (select private.my_account_ids()));
alter policy offer_amazon_read on public.offer_amazon using (allegro_account_id in (select private.my_account_ids()));

-- 3. Przeczytane alerty. Alert jest wyliczany z danych, więc zapisujemy jego stały identyfikator i wersję (np. koszt i cenę):
-- zmiana wersji oznacza nowe zdarzenie i alert znów jest nieprzeczytany.
create table public.alert_reads (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  allegro_account_id uuid not null references public.allegro_accounts (id) on delete cascade,
  alert_id text not null check (length(alert_id) between 1 and 100),
  version text not null default '' check (length(version) <= 300),
  read_at timestamptz not null default now(),
  primary key (user_id, allegro_account_id, alert_id)
);
create index alert_reads_account_idx on public.alert_reads (allegro_account_id);
alter table public.alert_reads enable row level security;
revoke all on public.alert_reads from anon, authenticated;
grant select, insert, update, delete on public.alert_reads to authenticated;
create policy alert_reads_own on public.alert_reads for all to authenticated
  using (user_id = (select auth.uid()) and allegro_account_id in (select private.my_account_ids()))
  with check (user_id = (select auth.uid()) and allegro_account_id in (select private.my_account_ids()));
