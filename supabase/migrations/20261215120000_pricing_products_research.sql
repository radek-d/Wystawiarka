-- Ustawienia cen, akceptacja zmian cen, karta produktu, archiwum, wyszukiwarka nisz i diagnostyka.
-- Migracja tylko dodaje tabele i kolumny; istniejących danych nie zmienia.

-- ---------- Ustawienia cen i cele ----------
alter table public.pricing_settings
  add column min_profit_net numeric(12, 2) not null default 10 check (min_profit_net >= 0);

create table public.monthly_goals (
  allegro_account_id uuid not null references public.allegro_accounts (id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  new_offers int not null check (new_offers between 0 and 100000),
  updated_by uuid references public.profiles (id) default auth.uid(),
  updated_at timestamptz not null default now(),
  primary key (allegro_account_id, month)
);
create index monthly_goals_updated_by_idx on public.monthly_goals (updated_by);
alter table public.monthly_goals enable row level security;
create policy goals_read on public.monthly_goals for select to authenticated using (private.has_account(allegro_account_id));
create policy goals_insert on public.monthly_goals for insert to authenticated
  with check ((select private.is_full_access()) and private.has_account(allegro_account_id));
create policy goals_update on public.monthly_goals for update to authenticated
  using ((select private.is_full_access()) and private.has_account(allegro_account_id))
  with check ((select private.is_full_access()) and private.has_account(allegro_account_id));

-- ---------- Propozycje cen ----------
alter table public.offer_amazon add column commission_gross numeric(12, 2);

-- Jeden wiersz = jedna wersja propozycji (koszt, cena Allegro i cena proponowana). Zapisuje wyłącznie serwer.
create table public.price_proposals (
  id uuid primary key default gen_random_uuid(),
  offer_id uuid not null references public.offers (id) on delete cascade,
  allegro_account_id uuid not null references public.allegro_accounts (id) on delete cascade,
  status text not null default 'open' check (status in ('open', 'sending', 'uncertain', 'confirmed', 'rejected', 'resolved')),
  current_price numeric(12, 2) not null,
  proposed_price numeric(12, 2),       -- null: nie znaleziono ceny spełniającej próg
  purchase_gross numeric(12, 2),
  final_price numeric(12, 2),          -- cena zatwierdzona przez człowieka
  approval_id uuid references public.approvals (id),
  decided_by uuid references public.profiles (id),
  decided_at timestamptz,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Najwyżej jedna otwarta lub wysyłana zmiana ceny na ofertę: blokuje dwie równoczesne akceptacje.
create unique index price_proposals_active on public.price_proposals (offer_id) where status in ('open', 'sending', 'uncertain');
create index price_proposals_offer_idx on public.price_proposals (offer_id, created_at desc);
create index price_proposals_account_idx on public.price_proposals (allegro_account_id, status);
create index price_proposals_approval_idx on public.price_proposals (approval_id);
create index price_proposals_decided_by_idx on public.price_proposals (decided_by);
alter table public.price_proposals enable row level security;
create policy proposals_read on public.price_proposals for select to authenticated using (private.has_account(allegro_account_id));

-- ---------- Karta produktu ----------
alter table public.products
  add column ean text,
  add column updated_at timestamptz not null default now(),
  add column updated_by uuid references public.profiles (id);
create index products_updated_by_idx on public.products (updated_by);
alter table public.amazon_sources add column checked_at timestamptz, add column last_error text;

-- Historia cen zakupu: wpis przy pierwszym odczycie i przy każdej zmianie ceny.
create table public.amazon_price_history (
  id bigint generated always as identity primary key,
  offer_id uuid references public.offers (id) on delete cascade,
  allegro_account_id uuid references public.allegro_accounts (id) on delete cascade,
  amazon_source_id uuid references public.amazon_sources (id) on delete cascade,
  price numeric(12, 2) not null,
  read_at timestamptz not null default now(),
  check ((offer_id is not null and allegro_account_id is not null) or (offer_id is null and allegro_account_id is null and amazon_source_id is not null))
);
create index amazon_price_history_offer_idx on public.amazon_price_history (offer_id, read_at desc);
create index amazon_price_history_source_idx on public.amazon_price_history (amazon_source_id, read_at desc);
create index amazon_price_history_account_idx on public.amazon_price_history (allegro_account_id);
alter table public.amazon_price_history enable row level security;
create policy price_history_read on public.amazon_price_history for select to authenticated
  using (case when allegro_account_id is null then (select private.is_member()) else private.has_account(allegro_account_id) end);

-- ---------- Archiwum ----------
alter table public.offers
  add column archived_by uuid references public.profiles (id),
  add column archive_reason text,
  add column archive_snapshot jsonb;
create index offers_archived_idx on public.offers (allegro_account_id, archived_at desc) where archived_at is not null;
create index offers_archived_by_idx on public.offers (archived_by) where archived_by is not null;

alter table public.approvals drop constraint approvals_subject_type_check,
  add constraint approvals_subject_type_check check (subject_type in
    ('draft_create', 'draft_publish', 'price_change', 'offer_remove', 'offer_edit', 'offer_archive', 'offer_restore', 'product_link', 'source_change'));
create index if not exists approvals_subject_idx on public.approvals (subject_id, approved_at desc);

-- ---------- Wyszukiwarka nisz ----------
-- Pliki z danymi rynkowymi (widoczne dla zespołu); usuwa autor albo szefostwo.
create table public.market_imports (
  id uuid primary key default gen_random_uuid(),
  source text not null check (length(source) between 1 and 120),
  period text not null check (length(period) between 1 and 120),
  read_on date not null,
  row_count int not null default 0,
  created_by uuid not null references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now()
);
create index market_imports_created_by_idx on public.market_imports (created_by);
create table public.market_items (
  id bigint generated always as identity primary key,
  import_id uuid not null references public.market_imports (id) on delete cascade,
  name text not null,
  niche text,
  category_id text,
  price_gross numeric(12, 2),
  sold int,
  competitors int,
  trend_pct numeric(8, 2),
  amazon_url text check (amazon_url is null or amazon_url ~ '^https://'),
  purchase_gross numeric(12, 2)
);
create index market_items_import_idx on public.market_items (import_id);
alter table public.market_imports enable row level security;
alter table public.market_items enable row level security;
create policy market_imports_read on public.market_imports for select to authenticated using ((select private.is_member()));
create policy market_imports_insert on public.market_imports for insert to authenticated
  with check ((select private.is_member()) and created_by = (select auth.uid()));
create policy market_imports_delete on public.market_imports for delete to authenticated
  using ((select private.is_full_access()) or ((select private.is_member()) and created_by = (select auth.uid())));
create policy market_items_read on public.market_items for select to authenticated using ((select private.is_member()));
create policy market_items_insert on public.market_items for insert to authenticated
  with check (exists (select 1 from public.market_imports i where i.id = import_id and i.created_by = (select auth.uid())) and (select private.is_member()));

-- Prywatna lista produktów: widzi i zmienia ją tylko właściciel (także szefostwo nie widzi cudzej).
create table public.saved_products (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade default auth.uid(),
  dedupe_key text not null,            -- rynek:ASIN albo numer oferty / nazwa, gdy nie ma linku
  name text not null check (length(name) between 1 and 300),
  amazon_url text check (amazon_url is null or amazon_url ~ '^https://'),
  marketplace text,
  asin text,
  niche text,
  category_id text,
  purchase_gross numeric(12, 2),
  purchase_read_at timestamptz,
  price_gross numeric(12, 2),
  margin_pct numeric(8, 4),
  calc_account_id uuid references public.allegro_accounts (id) on delete set null,
  source text,                         -- źródło i okres danych z analizy
  analyzed_at timestamptz,
  note text not null default '' check (length(note) <= 2000),
  status text not null default 'new' check (status in ('new', 'checking', 'ready', 'drafted', 'rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, dedupe_key)
);
create index saved_products_calc_account_idx on public.saved_products (calc_account_id);
alter table public.saved_products enable row level security;
create policy saved_own on public.saved_products for all to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()))
  with check (user_id = (select auth.uid()) and (select private.is_member()));

-- ---------- Diagnostyka ----------
alter table public.diagnostic_events add column resolved_by uuid references public.profiles (id);
create index diagnostic_events_resolved_by_idx on public.diagnostic_events (resolved_by);
create index diagnostic_events_open_idx on public.diagnostic_events (last_seen_at desc) where resolved_at is null;
