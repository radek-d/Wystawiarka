-- Rola i konta Allegro bieżącego użytkownika w jednym zapytaniu (zamiast trzech przy każdym wejściu na stronę).
-- security invoker: obowiązują zwykłe reguły RLS tabel.
create or replace function public.my_workspace() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'role', (select m.role from public.team_memberships m where m.user_id = (select auth.uid())),
    'accounts', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'code', a.code, 'name', a.name, 'environment', a.environment) order by a.app_slot)
      from public.allegro_accounts a
      join public.account_access x on x.allegro_account_id = a.id and x.user_id = (select auth.uid())
    ), '[]'::jsonb)
  );
$$;
revoke all on function public.my_workspace() from public, anon;
grant execute on function public.my_workspace() to authenticated;
