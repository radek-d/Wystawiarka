-- Usuwanie szkiców (autor lub szefostwo) oraz usuwanie/kończenie ofert Allegro z zapisem decyzji.

-- Szkic usuwa jego autor albo szefostwo/administrator; nie dotyczy szkiców z ofertą w Allegro ani w trakcie jej tworzenia.
drop policy drafts_delete on public.drafts;
create policy drafts_delete on public.drafts for delete to authenticated
  using (
    ((select private.is_full_access()) or created_by = (select auth.uid()))
    and private.has_account(allegro_account_id)
    and allegro_offer_id is null
    and status not in ('APPROVED', 'CREATING', 'UNCERTAIN')
  );

-- Historia operacji zostaje po usunięciu szkicu (np. nieudana próba utworzenia oferty).
alter table public.allegro_operations drop constraint allegro_operations_draft_id_fkey,
  add constraint allegro_operations_draft_id_fkey foreign key (draft_id) references public.drafts (id) on delete set null;

-- Decyzja o usunięciu/zakończeniu oferty i jej wykonanie w Allegro.
alter table public.approvals drop constraint approvals_subject_type_check,
  add constraint approvals_subject_type_check check (subject_type in ('draft_create', 'draft_publish', 'price_change', 'offer_remove'));
alter table public.allegro_operations drop constraint allegro_operations_kind_check,
  add constraint allegro_operations_kind_check check (kind in ('create_offer', 'publish_offer', 'change_price', 'delete_offer', 'end_offer'));
