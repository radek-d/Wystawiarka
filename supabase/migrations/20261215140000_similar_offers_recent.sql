-- Data rozpoczęcia oferty w Allegro. Podpowiedzi kategorii biorą tylko oferty z ostatnich 3 miesięcy,
-- bo starsze mogą mieć złe dane (decyzja użytkownika, 15.12.2026).
alter table public.offers add column started_at timestamptz;

-- Ładuje pg_trgm w tej sesji; bez tego baza odmawia ustawienia progu w definicji funkcji.
select extensions.similarity('a', 'a');

create or replace function public.similar_offer_categories(p_phrases text[])
returns table (category_id text, offers integer, examples text[])
language sql stable security definer
set search_path = ''
set pg_trgm.word_similarity_threshold = 0.45
as $$
  with acc as materialized (
    select a.id from public.allegro_accounts a where private.has_account(a.id)
  ), hits as (
    select h.title, h.category_id, max(h.score) as score
    from unnest(p_phrases[1:6]) as p(phrase)
    cross join lateral (
      select o.title, o.category_id, extensions.word_similarity(left(p.phrase, 200), o.title) as score
      from public.offers o
      where left(p.phrase, 200) operator(extensions.<%) o.title
        and o.allegro_account_id in (select id from acc)
        and o.started_at >= now() - interval '3 months'
        and o.category_id is not null and o.status is distinct from 'DELETED'
      order by score desc
      limit 15
    ) h
    group by h.title, h.category_id
  )
  select h.category_id, count(*)::integer, (array_agg(h.title order by h.score desc))[1:3]
  from hits h
  group by h.category_id
  order by sum(h.score) desc
  limit 6
$$;
