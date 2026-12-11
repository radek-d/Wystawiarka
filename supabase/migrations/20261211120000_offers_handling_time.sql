-- Czas wysyłki oferty odczytany z Allegro (lista ofert go nie zwraca; dociągany dla widocznych wierszy rejestru).
alter table public.offers add column handling_time text, add column handling_read_at timestamptz;
