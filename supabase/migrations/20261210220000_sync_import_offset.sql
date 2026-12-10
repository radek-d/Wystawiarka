-- Wznawianie przerwanego pełnego importu (strona) i czas jego startu do oznaczenia usuniętych ofert.
alter table public.allegro_sync_state add column import_offset int, add column import_started_at timestamptz;
