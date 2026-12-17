-- Nazwy i ścieżki kategorii Allegro po numerze: stare oferty mają tylko category_id, a pulpit grupuje marżę po kategorii.
-- Kategorie są publiczne w Allegro, więc odczyt ma każdy zalogowany; zapis tylko serwer (service role).
create table public.allegro_categories (
  id text primary key,
  name text not null,
  path text not null,
  fetched_at timestamptz not null default now()
);
alter table public.allegro_categories enable row level security;
create policy allegro_categories_read on public.allegro_categories for select to authenticated using (true);
