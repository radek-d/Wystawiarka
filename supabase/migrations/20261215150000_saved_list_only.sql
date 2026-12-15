-- Wyszukiwarka nisz usunięta (decyzja z 15 grudnia 2026 r.). Zostaje prywatna lista produktów do generowania ofert.
-- Tabele i kolumny poniżej były puste. Stan produktu na liście wynika ze szkicu o tym samym linku Amazon.
drop table public.market_items;
drop table public.market_imports;
alter table public.saved_products
  drop column niche, drop column category_id, drop column price_gross, drop column margin_pct, drop column calc_account_id,
  drop column source, drop column analyzed_at, drop column status,
  alter column amazon_url set not null, alter column marketplace set not null, alter column asin set not null;
