-- Odczyty ceny i dostawy z amazon.pl dla ofert z linkiem Amazon (także starego asortymentu: tylko odczyt, bez zmian w Allegro).
-- Osobna tabela: odświeżanie nie zmienia oferty ani szkicu.
create table public.offer_amazon (
  offer_id uuid primary key references public.offers (id) on delete cascade,
  allegro_account_id uuid not null references public.allegro_accounts (id) on delete cascade,
  price numeric(12, 2),               -- ostatnia udana cena (PLN)
  price_read_at timestamptz,
  prev_price numeric(12, 2),          -- cena przed ostatnią zmianą
  prev_read_at timestamptz,
  delivery_date date,
  delivery_text text,
  checked_at timestamptz,             -- ostatnia próba (także nieudana)
  error text,
  sale_gross numeric(12, 2),          -- cena Allegro, dla której liczono marżę
  margin_pct numeric(8, 4),
  profit_net numeric(12, 2),
  required_margin_pct numeric(6, 2),
  below_threshold boolean,
  suggested_price numeric(12, 2),     -- najniższa cena X,99 spełniająca próg (propozycja, nic nie zmienia w Allegro)
  calc_error text,
  calculated_at timestamptz
);
create index offer_amazon_account_idx on public.offer_amazon (allegro_account_id);

alter table public.offer_amazon enable row level security;
create policy offer_amazon_read on public.offer_amazon for select to authenticated
  using (private.has_account(allegro_account_id));

-- Kiedy cena Amazon ostatnio się zmieniła (alert „Zmiana ceny Amazon” przez 30 dni).
alter table public.offer_amazon add column price_changed_at timestamptz;
