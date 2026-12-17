-- D31: oferta wystawiana od razu po akceptacji. Gdy synchronizacja zobaczy ją jako aktywną, szkic w toku aktywacji
-- (albo nieaktywny) przechodzi na ACTIVE i dostaje zdarzenie „published” do wskaźników pracy.
create or replace function private.draft_active_from_offer() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  update public.drafts set status = 'ACTIVE', last_error = null
    where id = new.draft_id and status in ('PENDING_PUBLISH', 'CREATED_INACTIVE');
  if found then
    insert into public.work_events (allegro_account_id, draft_id, kind) values (new.allegro_account_id, new.draft_id, 'published');
  end if;
  return null;
end $$;
revoke all on function private.draft_active_from_offer() from public;

create trigger offers_draft_active after insert or update of status on public.offers
  for each row when (new.status = 'ACTIVE' and new.draft_id is not null)
  execute function private.draft_active_from_offer();
