-- Stan synchronizacji przyrostowej (GET /sale/offer-events) osobno dla każdego konta Allegro. Tylko serwer (service role).
create table public.allegro_sync_state (
  allegro_account_id uuid primary key references public.allegro_accounts (id) on delete cascade,
  last_event_id text,                      -- ostatnie przetworzone zdarzenie (zapisywane po potwierdzonym zapisie zmian)
  last_full_import_at timestamptz,
  last_sync_at timestamptz,
  last_error text,
  updated_at timestamptz not null default now()
);
alter table public.allegro_sync_state enable row level security;
create policy sync_state_read on public.allegro_sync_state for select to authenticated using ((select private.is_full_access()));
