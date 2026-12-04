-- =============================================================================
-- Trash, and the Create and Full folder-access levels
--
--   trash_document()      a whole document and its files
--   trash_version()       the latest file of a document (wrong file uploaded); the
--                         document goes back to the file before it, or to waiting
--                         for an upload
--   trash_folder()        a folder with its sub-folders and documents, as one item
--   restore_trash_item()  puts an item back exactly as it was
--   purge_trash_item()    removes an item for good (returns the stored files, which
--   purge_due_trash()     the server then deletes from Storage); the daily job
--                         purges everything past its retention period
--
-- Who may delete:
--   * the uploader of a file, within the delete window and only while no reviewer
--     has approved or rejected it (the window is set in institute settings; 0
--     turns this off)
--   * people with document.delete, at any time, with a reason
--   * people with Full access to the folder, for what is inside it
--
-- Trashed rows stay where they are, marked with trash_item_id, so restoring is
-- exact. Row level security and every security-definer reader ignore them, and a
-- guard trigger refuses any change to them outside the trash functions.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Settings and permission wording
-- -----------------------------------------------------------------------------
alter table public.institute_settings
  add column upload_delete_window_hours int not null default 24,
  add column trash_retention_days int not null default 30,
  add constraint institute_settings_delete_window check (upload_delete_window_hours between 0 and 720),
  add constraint institute_settings_trash_retention check (trash_retention_days between 1 and 365);

update public.permissions
   set description = 'Delete any document, and folders that hold files (to the Trash); empty the Trash'
 where key = 'document.delete';

-- -----------------------------------------------------------------------------
-- Tables
-- -----------------------------------------------------------------------------
create type public.trash_kind as enum ('document', 'version', 'folder');

-- One row per delete. Names and the location are kept for display, since the
-- rows they describe are hidden.
create table public.trash_items (
  id             uuid primary key default gen_random_uuid(),
  kind           public.trash_kind not null,
  department_id  uuid not null references public.departments (id),
  document_id    uuid,
  version_id     uuid,
  -- The folder deleted, or the folder the document is in.
  folder_id      uuid,
  name           text not null,
  location       text,
  reason         text check (char_length(reason) <= 500),
  file_count     int not null default 0,
  folder_count   int not null default 0,
  meta           jsonb not null default '{}'::jsonb,
  deleted_by     uuid references public.profiles (id) on delete set null,
  deleted_at     timestamptz not null default now(),
  purge_after    timestamptz not null
);
create index trash_items_department_idx on public.trash_items (department_id, deleted_at desc);
create index trash_items_deleted_by_idx on public.trash_items (deleted_by);
create index trash_items_purge_idx on public.trash_items (purge_after);
create index trash_items_document_idx on public.trash_items (document_id) where document_id is not null;
create index trash_items_folder_idx on public.trash_items (folder_id) where folder_id is not null;

alter table public.documents add column trash_item_id uuid references public.trash_items (id);
alter table public.document_versions add column trash_item_id uuid references public.trash_items (id);
alter table public.folders add column trash_item_id uuid references public.trash_items (id);
create index documents_trash_item_idx on public.documents (trash_item_id) where trash_item_id is not null;
create index document_versions_trash_item_idx on public.document_versions (trash_item_id) where trash_item_id is not null;
create index folders_trash_item_idx on public.folders (trash_item_id) where trash_item_id is not null;

-- Stored files the server could not delete after a purge; retried by the daily job.
create table public.pending_file_removals (
  bucket      text not null,
  path        text not null,
  attempts    int not null default 1,
  last_error  text,
  created_at  timestamptz not null default now(),
  primary key (bucket, path)
);

alter table public.trash_items enable row level security;
alter table public.pending_file_removals enable row level security;

-- What you deleted; your department's Trash if you manage it; everything with document.delete.
create policy trash_items_select on public.trash_items
  for select to authenticated using (
    deleted_by = (select auth.uid())
    or (select public.has_perm('document.delete'))
    or public.can_create_documents(department_id)
    or public.can_manage_folders(department_id)
  );
-- pending_file_removals: no policies, service role only.

-- -----------------------------------------------------------------------------
-- Guard: nothing changes a trashed row, or adds to a trashed folder, except the
-- trash functions (app.trash_op) and cascades from other triggers.
-- -----------------------------------------------------------------------------
create or replace function public.trash_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(current_setting('app.trash_op', true), '') = 'on' or pg_trigger_depth() > 1 then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if old.trash_item_id is not null then
      raise exception '"%" is in the Trash. Restore it first.', old.name using errcode = '23514';
    end if;
  end if;
  if new.trash_item_id is not null then
    raise exception 'Use Delete to move items to the Trash' using errcode = '42501';
  end if;
  if tg_table_name = 'documents' then
    if exists (select 1 from public.folders where id = new.folder_id and trash_item_id is not null) then
      raise exception 'This folder is in the Trash. Restore it first.' using errcode = '23514';
    end if;
  elsif new.parent_id is not null
        and exists (select 1 from public.folders where id = new.parent_id and trash_item_id is not null) then
    raise exception 'This folder is in the Trash. Restore it first.' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger documents_trash_guard before insert or update on public.documents
  for each row execute function public.trash_guard();
create trigger folders_trash_guard before insert or update on public.folders
  for each row execute function public.trash_guard();

-- -----------------------------------------------------------------------------
-- Folder-access levels: 1 View, 2 Upload, 3 Create, 4 Full
-- -----------------------------------------------------------------------------
create or replace function public.folder_access_rank(p_access public.folder_access)
returns int
language sql
immutable
set search_path = public
as $$
  select case p_access::text when 'read' then 1 when 'write' then 2 when 'create' then 3 when 'manage' then 4 else 0 end;
$$;

-- The person's grants (their own, their department's, their groups'), carried down
-- through sub-folders; the highest level wins. Never private or trashed folders,
-- nor anything below one.
create or replace function public.folder_grant_levels(p_user uuid)
returns table (folder_id uuid, level int)
language sql
stable
security definer
set search_path = public
as $$
  with recursive me as (
    select id, department_id from public.profiles where id = p_user and is_active
  ),
  granted as (
    select fp.folder_id, public.folder_access_rank(fp.access) as level
    from public.folder_permissions fp, me
    where fp.user_id = me.id
       or fp.grantee_department_id = me.department_id
       or fp.group_id in (select m.group_id from public.user_group_members m where m.user_id = me.id)
  ),
  tree as (
    select f.id, g.level
    from granted g join public.folders f on f.id = g.folder_id
    where not f.is_private and f.trash_item_id is null
    union
    select c.id, t.level
    from tree t join public.folders c on c.parent_id = t.id
    where not c.is_private and c.trash_item_id is null
  )
  select id, max(level) from tree group by id;
$$;

-- Unchanged for existing callers: Upload and above may write.
create or replace function public.folder_access_for(p_user uuid)
returns table (folder_id uuid, can_write boolean)
language sql
stable
security definer
set search_path = public
as $$
  select l.folder_id, l.level >= 2 from public.folder_grant_levels(p_user) l;
$$;

create or replace function public.folder_grant_level_as(p_folder uuid, p_user uuid)
returns int
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select l.level from public.folder_grant_levels(p_user) l where l.folder_id = p_folder), 0);
$$;

-- The caller's grant level on a folder (0 = none). Department roles are separate.
create or replace function public.my_folder_grant_level(p_folder uuid)
returns int
language sql
stable
security definer
set search_path = public
as $$
  select public.folder_grant_level_as(p_folder, auth.uid());
$$;

create or replace function public.my_folder_grant_levels(p_folder_ids uuid[])
returns table (folder_id uuid, level int)
language sql
stable
security definer
set search_path = public
as $$
  select l.folder_id, l.level from public.folder_grant_levels(auth.uid()) l where l.folder_id = any(p_folder_ids);
$$;

-- -----------------------------------------------------------------------------
-- Row level security: trashed rows are hidden; Create may add sub-folders
-- -----------------------------------------------------------------------------
alter policy documents_select on public.documents using (
  trash_item_id is null
  and (public.can_view_document_row(id, department_id, assigned_uploader_id, created_by)
       or folder_id in (select public.my_readable_folder_ids()))
);

alter policy document_versions_select on public.document_versions using (
  trash_item_id is null and public.can_view_document(document_id)
);

-- "parent_id in readable" covers a folder a grantee has just created: the grant
-- already reaches it, but this statement's snapshot doesn't hold it yet.
alter policy folders_select on public.folders using (
  trash_item_id is null
  and case
    when not is_private then public.can_see_department(department_id)
                             or id in (select public.my_browsable_folder_ids())
                             or parent_id in (select public.my_readable_folder_ids())
    when kpi_assignment_id is not null then public.can_view_kpi_assignment(kpi_assignment_id)
    else public.has_perm('kpi.view_all') or public.can_assign_kpis(department_id)
  end
);

-- department_id is filled from the parent by folders_prepare before this check runs.
alter policy folders_insert on public.folders with check (
  level <> 'root' and (public.can_manage_folders(department_id) or public.my_folder_grant_level(parent_id) >= 3)
);

-- -----------------------------------------------------------------------------
-- Existing functions, now ignoring the Trash (and create_document allowing Create)
-- -----------------------------------------------------------------------------
create or replace function public.my_task_counts()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'to_upload', (select count(*) from public.documents
                  where trash_item_id is null and assigned_uploader_id = auth.uid() and status in ('pending_upload', 'changes_requested')),
    'changes_requested', (select count(*) from public.documents
                          where trash_item_id is null and assigned_uploader_id = auth.uid() and status = 'changes_requested'),
    'overdue', (select count(*) from public.documents
                where trash_item_id is null and assigned_uploader_id = auth.uid() and status in ('pending_upload', 'changes_requested')
                  and due_date < public.institute_today()),
    'to_review', (select count(*) from public.document_review_steps
                  where reviewer_id = auth.uid() and state = 'active'
                    and document_id not in (select id from public.documents where trash_item_id is not null)),
    'approved', (select count(*) from public.documents
                 where trash_item_id is null and assigned_uploader_id = auth.uid() and status = 'approved'),
    'kpi_to_fill', (select count(*) from public.kpi_entries e join public.kpi_assignments a on a.id = e.assignment_id
                    where a.user_id = auth.uid() and a.status = 'active' and e.status in ('open', 'changes_requested')),
    'kpi_overdue', (select count(*) from public.kpi_entries e join public.kpi_assignments a on a.id = e.assignment_id
                    where a.user_id = auth.uid() and a.status = 'active' and e.status in ('open', 'changes_requested')
                      and e.due_date < public.institute_today()),
    'kpi_to_review', (select count(*) from public.kpi_entries e join public.kpi_assignments a on a.id = e.assignment_id
                      where a.reviewer_id = auth.uid()
                        and (e.status = 'submitted'
                             or (e.status in ('open', 'changes_requested')
                                 and (e.due_date < public.institute_today() or a.status = 'ended')))),
    'kpi_to_score', (select count(*) from public.kpi_entries e join public.kpi_assignments a on a.id = e.assignment_id
                     where a.scorer_id = auth.uid() and e.status = 'approved'),
    'unread_notifications', (select count(*) from public.notifications
                             where user_id = auth.uid() and read_at is null)
  );
$$;

create or replace function public.user_open_work(p_user uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.has_perm('user.manage') then
    raise exception 'You do not have permission to manage users' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'uploads', (select count(*) from public.documents
                where trash_item_id is null and assigned_uploader_id = p_user and kpi_assignment_id is null
                  and status::text in ('pending_upload', 'changes_requested', 'in_review')),
    'reviews', (select count(*) from public.document_reviewers r join public.documents d on d.id = r.document_id
                where r.reviewer_id = p_user and d.trash_item_id is null and d.status::text not in ('approved', 'not_applicable')),
    'series', (select count(*) from public.recurring_series
               where kpi_assignment_id is null
                 and (uploader_id = p_user or slot_owner_id = p_user
                      or reviewer_rules @> jsonb_build_array(jsonb_build_object('user_id', p_user)))),
    'kpis', (select count(*) from public.kpi_assignments where user_id = p_user and status = 'active'),
    'kpi_reviews', (select count(*) from public.kpi_assignments a
                    where a.reviewer_id = p_user
                      and (a.status = 'active'
                           or exists (select 1 from public.kpi_entries e where e.assignment_id = a.id
                                      and e.status not in ('scored', 'not_applicable')))),
    'kpi_scores', (select count(*) from public.kpi_assignments a
                   where a.scorer_id = p_user
                     and (a.status = 'active'
                          or exists (select 1 from public.kpi_entries e where e.assignment_id = a.id
                                     and e.status not in ('scored', 'not_applicable')))),
    'reports', (select count(*) from public.profiles where reports_to_id = p_user and is_active)
  );
end;
$$;

create or replace function public.hand_over_work(p_from uuid, p_to uuid, p_move_reports boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_to_name text;
  d record;
  v_uploads int := 0;
  v_reviews int := 0;
  v_series int := 0;
  v_reports int := 0;
  v_kpi_reviews int := 0;
  v_kpi_scores int := 0;
begin
  if not public.has_perm('user.manage') then
    raise exception 'You do not have permission to manage users' using errcode = '42501';
  end if;
  if p_from = p_to then
    raise exception 'Choose someone else to take over the work' using errcode = '23514';
  end if;
  select full_name into v_to_name from public.profiles where id = p_to and is_active;
  if v_to_name is null then
    raise exception 'The person taking over must be an active user' using errcode = '23514';
  end if;

  -- A document's uploader may not review it, and nobody reviews twice. Refuse
  -- rather than silently shortening a review chain.
  select dd.name into d from public.documents dd
  where dd.trash_item_id is null and dd.status::text not in ('approved', 'not_applicable')
    and (
      (dd.assigned_uploader_id = p_from and dd.kpi_assignment_id is null
       and exists (select 1 from public.document_reviewers r where r.document_id = dd.id and r.reviewer_id = p_to))
      or (dd.assigned_uploader_id = p_to and exists (select 1 from public.document_reviewers r where r.document_id = dd.id and r.reviewer_id = p_from))
      or (exists (select 1 from public.document_reviewers r where r.document_id = dd.id and r.reviewer_id = p_from)
          and exists (select 1 from public.document_reviewers r where r.document_id = dd.id and r.reviewer_id = p_to))
    )
  limit 1;
  if found then
    raise exception '% is already the uploader or a reviewer of "%". Choose someone else, or change that document first.', v_to_name, d.name
      using errcode = '23514';
  end if;

  -- Nobody may review their own KPI.
  select a.kpi_name into d from public.kpi_assignments a
  where a.reviewer_id = p_from and a.user_id = p_to
    and (a.status = 'active'
         or exists (select 1 from public.kpi_entries e where e.assignment_id = a.id and e.status not in ('scored', 'not_applicable')))
  limit 1;
  if found then
    raise exception '% would become the reviewer of their own KPI "%". Choose someone else, or change its reviewer first.', v_to_name, d.kpi_name
      using errcode = '23514';
  end if;

  -- Nor score it.
  select a.kpi_name into d from public.kpi_assignments a
  where a.scorer_id = p_from and a.user_id = p_to
    and (a.status = 'active'
         or exists (select 1 from public.kpi_entries e where e.assignment_id = a.id and e.status not in ('scored', 'not_applicable')))
  limit 1;
  if found then
    raise exception '% would become the scorer of their own KPI "%". Choose someone else, or change its scorer first.', v_to_name, d.kpi_name
      using errcode = '23514';
  end if;

  -- Uploads (not KPI evidence, which is personal)
  for d in
    select id, name, status::text as status from public.documents
    where trash_item_id is null and assigned_uploader_id = p_from and kpi_assignment_id is null
      and status::text in ('pending_upload', 'changes_requested', 'in_review')
    for update
  loop
    update public.documents set assigned_uploader_id = p_to where id = d.id;
    if d.status <> 'in_review' then
      perform public.notify(p_to, 'upload_requested', 'Upload requested: ' || d.name,
                            'This upload was handed over to you.', d.id);
    end if;
    v_uploads := v_uploads + 1;
  end loop;

  -- Reviewer slots on open documents, and their waiting or active review steps
  update public.document_reviewers r set reviewer_id = p_to
  from public.documents dd
  where dd.id = r.document_id and dd.trash_item_id is null and r.reviewer_id = p_from and dd.status::text not in ('approved', 'not_applicable');
  get diagnostics v_reviews = row_count;

  for d in
    update public.document_review_steps s set reviewer_id = p_to
    where s.reviewer_id = p_from and s.state in ('waiting', 'active')
      and s.document_id not in (select id from public.documents where trash_item_id is not null)
    returning s.document_id, s.state
  loop
    if d.state = 'active' then
      perform public.notify(p_to, 'review_requested',
                            'Review requested: ' || (select name from public.documents where trash_item_id is null and id = d.document_id),
                            'This review was handed over to you.', d.document_id);
    end if;
  end loop;

  -- Recurring series: future periods go to the successor
  update public.recurring_series s
     set uploader_id = case when s.uploader_id = p_from then p_to else s.uploader_id end,
         slot_owner_id = case when s.slot_owner_id = p_from then p_to else s.slot_owner_id end,
         reviewer_rules = (
           select coalesce(jsonb_agg(case when e ->> 'user_id' = p_from::text then jsonb_set(e, '{user_id}', to_jsonb(p_to)) else e end order by o), '[]'::jsonb)
           from jsonb_array_elements(s.reviewer_rules) with ordinality as t(e, o)
         )
   where s.kpi_assignment_id is null
     and (s.uploader_id = p_from or s.slot_owner_id = p_from
          or s.reviewer_rules @> jsonb_build_array(jsonb_build_object('user_id', p_from)));
  get diagnostics v_series = row_count;
  update public.template_instances set slot_owner_id = p_to where slot_owner_id = p_from;

  -- KPIs they review or score, with anything still to decide
  update public.kpi_assignments a set reviewer_id = p_to
   where a.reviewer_id = p_from
     and (a.status = 'active'
          or exists (select 1 from public.kpi_entries e where e.assignment_id = a.id and e.status not in ('scored', 'not_applicable')));
  get diagnostics v_kpi_reviews = row_count;
  if v_kpi_reviews > 0 then
    perform public.notify_link(p_to, 'kpi_to_review', 'KPIs handed over to you',
      v_kpi_reviews || case when v_kpi_reviews = 1 then ' KPI' else ' KPIs' end || ' to review were handed over to you.', '/tasks');
  end if;
  update public.kpi_assignments a set scorer_id = p_to
   where a.scorer_id = p_from
     and (a.status = 'active'
          or exists (select 1 from public.kpi_entries e where e.assignment_id = a.id and e.status not in ('scored', 'not_applicable')));
  get diagnostics v_kpi_scores = row_count;
  if v_kpi_scores > 0 then
    perform public.notify_link(p_to, 'kpi_to_score', 'KPIs handed over to you',
      v_kpi_scores || case when v_kpi_scores = 1 then ' KPI' else ' KPIs' end || ' to score were handed over to you.', '/tasks');
  end if;
  update public.kpis set reviewer_user_id = p_to where reviewer_user_id = p_from;
  update public.kpis set scorer_user_id = p_to where scorer_user_id = p_from;

  if p_move_reports then
    update public.profiles set reports_to_id = p_to where reports_to_id = p_from and id <> p_to;
    get diagnostics v_reports = row_count;
  end if;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, department_id, meta)
  select auth.uid(), 'work_handed_over', 'user', p_from::text, p.department_id,
         jsonb_build_object('to_user_id', p_to, 'uploads', v_uploads, 'reviews', v_reviews,
                            'series', v_series, 'reports', v_reports, 'kpi_reviews', v_kpi_reviews, 'kpi_scores', v_kpi_scores)
  from public.profiles p where p.id = p_from;

  return jsonb_build_object('uploads', v_uploads, 'reviews', v_reviews, 'series', v_series,
                            'reports', v_reports, 'kpi_reviews', v_kpi_reviews, 'kpi_scores', v_kpi_scores);
end;
$$;

create or replace function public.reassign_series(p_series uuid, p_uploader uuid, p_reassign_open boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.recurring_series;
  d record;
begin
  select * into s from public.recurring_series where id = p_series for update;
  if not found or not public.can_create_documents(s.department_id) then
    raise exception 'You do not have permission to change this series' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles where id = p_uploader and is_active) then
    raise exception 'The uploader must be an active user' using errcode = '23514';
  end if;

  update public.recurring_series set uploader_id = p_uploader where id = p_series;

  if p_reassign_open then
    for d in
      select id, name from public.documents
      where trash_item_id is null and series_id = p_series and status::text in ('pending_upload', 'changes_requested') and assigned_uploader_id <> p_uploader
    loop
      -- The new uploader may not also be a reviewer of that document.
      delete from public.document_reviewers where document_id = d.id and reviewer_id = p_uploader;
      update public.documents set assigned_uploader_id = p_uploader where id = d.id;
      perform public.notify(p_uploader, 'upload_requested', 'Upload requested: ' || d.name,
                            'You have been asked to upload this document.', d.id);
    end loop;
  end if;
end;
$$;

create or replace function public.can_view_document(p_document_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.documents d
    where d.id = p_document_id
      and d.trash_item_id is null
      and (public.can_view_document_row(d.id, d.department_id, d.assigned_uploader_id, d.created_by)
           or d.folder_id in (select public.my_readable_folder_ids()))
  );
$$;

create or replace function public.can_upload_to_folder_as(p_folder uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.folders f
    where f.id = p_folder
      and not f.is_private
      and f.trash_item_id is null
      and (public.user_has_perm(p_user, 'document.create.any_dept')
           or (public.user_has_perm(p_user, 'document.create.own_dept')
               and f.department_id = (select department_id from public.profiles where id = p_user))
           or exists (select 1 from public.folder_access_for(p_user) a where a.folder_id = f.id and a.can_write))
  );
$$;

create or replace function public.set_folder_permission(
  p_folder_id uuid,
  p_user_id uuid,
  p_department_id uuid,
  p_group_id uuid,
  p_access public.folder_access
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_folder public.folders;
  v_existing public.folder_permissions;
  v_id uuid;
  v_code text;
  v_link text;
begin
  select * into v_folder from public.folders where id = p_folder_id;
  if not found or v_folder.is_private or v_folder.trash_item_id is not null then
    raise exception 'This folder cannot be shared' using errcode = '23514';
  end if;
  if not public.can_manage_folder_access(v_folder.department_id) then
    raise exception 'You do not have permission to manage access to this folder' using errcode = '42501';
  end if;
  if num_nonnulls(p_user_id, p_department_id, p_group_id) <> 1 then
    raise exception 'Choose a person, a department or a group' using errcode = '23514';
  end if;
  if p_user_id is not null and not exists (select 1 from public.profiles where id = p_user_id and is_active) then
    raise exception 'Access can only be given to an active user' using errcode = '23514';
  end if;
  if p_department_id is not null and not exists (select 1 from public.departments where id = p_department_id and is_active) then
    raise exception 'Access can only be given to an active department' using errcode = '23514';
  end if;
  if p_group_id is not null and not exists (select 1 from public.user_groups where id = p_group_id) then
    raise exception 'Group not found' using errcode = '23503';
  end if;

  select * into v_existing from public.folder_permissions
  where folder_id = p_folder_id
    and user_id is not distinct from p_user_id
    and grantee_department_id is not distinct from p_department_id
    and group_id is not distinct from p_group_id
  for update;

  if found and v_existing.access = p_access then
    return v_existing.id;
  end if;

  if v_existing.id is not null then
    update public.folder_permissions set access = p_access, granted_by = auth.uid()
    where id = v_existing.id
    returning id into v_id;
  else
    insert into public.folder_permissions (folder_id, user_id, grantee_department_id, group_id, access, granted_by)
    values (p_folder_id, p_user_id, p_department_id, p_group_id, p_access, auth.uid())
    returning id into v_id;
  end if;

  select code into v_code from public.departments where id = v_folder.department_id;
  v_link := '/repository/' || v_code || case when v_folder.level = 'root' then '' else '/' || v_folder.id end;

  insert into public.notifications (user_id, type, title, body, link, actor_id)
  select p.id, 'folder_shared', 'Folder shared: ' || v_folder.name,
         case p_access::text
           when 'manage' then 'You can now view, upload, create folders and requirements, and delete in this folder.'
           when 'create' then 'You can now view, upload, and create folders and requirements in this folder.'
           when 'write' then 'You can now view and upload files in this folder.'
           else 'You can now view the files in this folder.' end,
         v_link, auth.uid()
  from public.profiles p
  where p.is_active
    and p.id is distinct from auth.uid()
    and (p.id = p_user_id
         or p.department_id = p_department_id
         or p.id in (select m.user_id from public.user_group_members m where m.group_id = p_group_id));

  return v_id;
end;
$$;

create or replace function public.create_document(
  p_folder_id uuid,
  p_name text,
  p_document_type_id uuid,
  p_reference_id text,
  p_description text,
  p_uploader_id uuid,
  p_requires_review boolean,
  p_reviewer_ids uuid[],
  p_due_date date
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_folder public.folders;
  v_id uuid;
begin
  select * into v_folder from public.folders where id = p_folder_id;
  if not found or v_folder.trash_item_id is not null
     or not (public.can_see_department(v_folder.department_id) or p_folder_id in (select public.my_browsable_folder_ids())) then
    raise exception 'Folder not found' using errcode = '23503';
  end if;
  if not (public.can_create_documents(v_folder.department_id) or public.folder_grant_level_as(p_folder_id, auth.uid()) >= 3) then
    raise exception 'You do not have permission to create documents in this department' using errcode = '42501';
  end if;
  if not exists (select 1 from public.document_types where id = p_document_type_id and is_active) then
    raise exception 'Select an active document type' using errcode = '23514';
  end if;
  if not exists (select 1 from public.profiles where id = p_uploader_id and is_active) then
    raise exception 'The uploader must be an active user' using errcode = '23514';
  end if;
  if p_requires_review and coalesce(array_length(p_reviewer_ids, 1), 0) = 0 then
    raise exception 'Add at least one reviewer, or turn review off' using errcode = '23514';
  end if;

  insert into public.documents (
    folder_id, department_id, name, reference_id, document_type_id, description,
    assigned_uploader_id, requires_review, due_date, created_by
  ) values (
    p_folder_id, v_folder.department_id, p_name, p_reference_id, p_document_type_id, nullif(btrim(p_description), ''),
    p_uploader_id, p_requires_review, p_due_date, auth.uid()
  )
  returning id into v_id;

  perform public.set_document_reviewers(v_id, p_uploader_id, case when p_requires_review then p_reviewer_ids else '{}' end);
  perform public.notify(p_uploader_id, 'upload_requested', 'Upload requested: ' || btrim(p_name),
                        'You have been asked to upload this document.', v_id);
  return v_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------
-- "Department / Folder / Sub-folder", for showing where a deleted item was.
create or replace function public.folder_path_text(p_folder uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  with recursive up as (
    select f.id, f.parent_id, f.name, 0 as n from public.folders f where f.id = p_folder
    union all
    select p.id, p.parent_id, p.name, up.n + 1 from public.folders p join up on p.id = up.parent_id
  )
  select string_agg(name, ' / ' order by n desc) from up;
$$;

create or replace function public.trash_new_item(
  p_kind public.trash_kind, p_department uuid, p_document uuid, p_version uuid, p_folder uuid,
  p_name text, p_location text, p_reason text, p_files int, p_folders int, p_meta jsonb
)
returns uuid
language sql
security definer
set search_path = public
as $$
  insert into public.trash_items (kind, department_id, document_id, version_id, folder_id, name, location, reason,
                                  file_count, folder_count, meta, deleted_by, purge_after)
  select p_kind, p_department, p_document, p_version, p_folder, p_name, p_location, nullif(btrim(p_reason), ''),
         p_files, p_folders, coalesce(p_meta, '{}'::jsonb), auth.uid(),
         now() + make_interval(days => coalesce((select s.trash_retention_days from public.institute_settings s limit 1), 30))
  returning id;
$$;

create or replace function public.trash_audit(p_action text, p_item uuid)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, department_id, meta)
  select public.current_actor(), p_action,
         case t.kind when 'folder' then 'folder' when 'version' then 'document_version' else 'document' end,
         coalesce(t.document_id, t.folder_id)::text, t.department_id,
         jsonb_build_object('name', t.name, 'location', t.location, 'reason', t.reason, 'kind', t.kind,
                            'files', t.file_count, 'folders', t.folder_count,
                            'version_no', t.meta -> 'version_no', 'filename', t.meta -> 'filename')
  from public.trash_items t where t.id = p_item;
$$;

-- Uploaders may delete their own file only within the window set in institute settings.
create or replace function public.trash_check_window(p_since timestamptz)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_hours int := coalesce((select s.upload_delete_window_hours from public.institute_settings s limit 1), 24);
begin
  if v_hours = 0 then
    raise exception 'Deleting your own uploads is turned off. Ask an administrator to delete it.' using errcode = '42501';
  end if;
  if now() > p_since + make_interval(hours => v_hours) then
    raise exception 'Uploaders can delete a file only within % of uploading it. Ask an administrator to delete it.',
      case when v_hours % 24 = 0 then (v_hours / 24) || case when v_hours = 24 then ' day' else ' days' end
           when v_hours = 1 then '1 hour'
           else v_hours || ' hours' end
      using errcode = '42501';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Moving to the Trash
-- -----------------------------------------------------------------------------
create or replace function public.trash_document(p_document_id uuid, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  d public.documents;
  v_own boolean;
  v_item uuid;
  v_files int;
begin
  select * into d from public.documents where id = p_document_id for update;
  if not found or d.trash_item_id is not null or not public.can_view_document(p_document_id) then
    raise exception 'Document not found' using errcode = '42501';
  end if;
  if d.is_private or d.kpi_assignment_id is not null then
    raise exception 'KPI evidence cannot be deleted here' using errcode = '23514';
  end if;
  if d.template_instance_id is not null or d.series_id is not null then
    raise exception 'This document belongs to a program or a recurring requirement. Mark it not applicable instead.'
      using errcode = '23514';
  end if;
  if exists (select 1 from public.kpi_entry_files where document_id = d.id) then
    raise exception 'This file is attached as KPI evidence, so it cannot be deleted' using errcode = '23514';
  end if;

  v_own := d.is_direct and d.assigned_uploader_id = auth.uid();
  if not (public.has_perm('document.delete') or public.my_folder_grant_level(d.folder_id) >= 4) then
    if not v_own then
      raise exception 'You do not have permission to delete this document' using errcode = '42501';
    end if;
    if exists (select 1 from public.document_review_steps where document_id = d.id and state in ('approved', 'rejected')) then
      raise exception 'A reviewer has already acted on this file, so only an administrator can delete it' using errcode = '42501';
    end if;
    perform public.trash_check_window(d.created_at);
  elsif not v_own and nullif(btrim(p_reason), '') is null then
    raise exception 'Give a reason' using errcode = '23514';
  end if;

  select count(*) into v_files from public.document_versions where document_id = d.id and trash_item_id is null;
  v_item := public.trash_new_item('document', d.department_id, d.id, null, d.folder_id, d.name,
                                  public.folder_path_text(d.folder_id), p_reason, v_files, 0,
                                  jsonb_build_object('reference_id', d.reference_id));

  perform set_config('app.trash_op', 'on', true);
  update public.documents set trash_item_id = v_item where id = d.id;
  update public.document_versions set trash_item_id = v_item where document_id = d.id and trash_item_id is null;
  perform set_config('app.trash_op', 'off', true);

  perform public.trash_audit('trashed', v_item);
  return v_item;
end;
$$;

-- The latest file of a document. The document goes back to the file before it, or to
-- waiting for an upload; open review steps on this file are set aside.
create or replace function public.trash_version(p_version_id uuid, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.document_versions;
  d public.documents;
  prev public.document_versions;
  v_own boolean;
  v_status text;
  v_steps jsonb;
  v_item uuid;
begin
  select * into v from public.document_versions where id = p_version_id;
  if not found or v.trash_item_id is not null then
    raise exception 'File not found' using errcode = '42501';
  end if;
  select * into d from public.documents where id = v.document_id for update;
  if d.trash_item_id is not null or not public.can_view_document(d.id) then
    raise exception 'File not found' using errcode = '42501';
  end if;
  if d.is_private or d.kpi_assignment_id is not null then
    raise exception 'KPI evidence cannot be deleted here' using errcode = '23514';
  end if;
  if d.current_version_id is distinct from v.id then
    raise exception 'Only the latest file of a document can be deleted' using errcode = '23514';
  end if;
  if d.status::text = 'not_applicable' then
    raise exception 'This document is marked not applicable. Reopen it first.' using errcode = '23514';
  end if;
  if exists (select 1 from public.kpi_entry_files where version_id = v.id) then
    raise exception 'This file is attached as KPI evidence, so it cannot be deleted' using errcode = '23514';
  end if;

  select * into prev from public.document_versions
  where document_id = d.id and trash_item_id is null and id <> v.id
  order by version_no desc limit 1;
  if prev.id is null and d.is_direct then
    raise exception 'This is the only file of this document. Delete the document instead.' using errcode = '23514';
  end if;

  v_own := v.uploaded_by = auth.uid() and d.assigned_uploader_id = auth.uid();
  if not (public.has_perm('document.delete') or public.my_folder_grant_level(d.folder_id) >= 4) then
    if not v_own then
      raise exception 'You do not have permission to delete this file' using errcode = '42501';
    end if;
    if exists (select 1 from public.document_review_steps where version_id = v.id and state in ('approved', 'rejected')) then
      raise exception 'A reviewer has already acted on this file, so only an administrator can delete it' using errcode = '42501';
    end if;
    perform public.trash_check_window(v.uploaded_at);
  elsif not v_own and nullif(btrim(p_reason), '') is null then
    raise exception 'Give a reason' using errcode = '23514';
  end if;

  if prev.id is null then
    v_status := 'pending_upload';
  elsif exists (select 1 from public.document_review_steps where version_id = prev.id and state = 'rejected') then
    v_status := 'changes_requested';
  else
    v_status := 'approved';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'state', s.state)), '[]'::jsonb) into v_steps
  from public.document_review_steps s where s.version_id = v.id and s.state in ('waiting', 'active');

  v_item := public.trash_new_item('version', d.department_id, d.id, v.id, d.folder_id,
                                  d.name || ' (version ' || v.version_no || ')', public.folder_path_text(d.folder_id), p_reason, 1, 0,
                                  jsonb_build_object('version_no', v.version_no, 'filename', v.original_filename,
                                                     'status_before', d.status, 'reverted_to', prev.id,
                                                     'status_after', v_status, 'steps', v_steps));

  perform set_config('app.trash_op', 'on', true);
  update public.document_review_steps set state = 'skipped' where version_id = v.id and state in ('waiting', 'active');
  update public.document_versions set trash_item_id = v_item where id = v.id;
  update public.documents set current_version_id = prev.id, status = v_status::public.document_status where id = d.id;
  perform set_config('app.trash_op', 'off', true);

  perform public.trash_audit('trashed', v_item);
  return v_item;
end;
$$;

-- A folder with its sub-folders and documents, as one item. Empty folders need
-- folder management rights; folders that hold files also need document.delete.
-- Full access on the parent folder covers both.
create or replace function public.trash_folder(p_folder_id uuid, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  f public.folders;
  v_folders uuid[];
  v_docs int;
  v_subs int;
  v_full boolean;
  v_item uuid;
begin
  select * into f from public.folders where id = p_folder_id for update;
  if not found or f.trash_item_id is not null
     or not (public.can_see_department(f.department_id) or f.id in (select public.my_browsable_folder_ids())) then
    raise exception 'Folder not found' using errcode = '42501';
  end if;
  if f.level = 'root' then
    raise exception 'Department folders cannot be deleted' using errcode = '23514';
  end if;

  with recursive sub as (
    select id from public.folders where id = f.id
    union all
    select c.id from public.folders c join sub on c.parent_id = sub.id
  )
  select array_agg(id) into v_folders from sub;

  if exists (select 1 from public.folders where id = any(v_folders) and (is_private or kpi_assignment_id is not null)) then
    raise exception 'KPI folders cannot be deleted' using errcode = '23514';
  end if;
  if exists (select 1 from public.folders where id = any(v_folders) and template_instance_id is not null)
     or exists (select 1 from public.template_instances where root_folder_id = any(v_folders))
     or exists (select 1 from public.recurring_series where folder_id = any(v_folders)) then
    raise exception 'Folders created from a template cannot be deleted' using errcode = '23514';
  end if;
  if exists (select 1 from public.kpi_entry_files k join public.documents d on d.id = k.document_id
             where d.folder_id = any(v_folders)) then
    raise exception 'A file in this folder is attached as KPI evidence, so the folder cannot be deleted' using errcode = '23514';
  end if;

  select count(*) into v_docs from public.documents where folder_id = any(v_folders) and trash_item_id is null;
  select count(*) into v_subs from public.folders where id = any(v_folders) and id <> f.id and trash_item_id is null;
  v_full := public.my_folder_grant_level(f.parent_id) >= 4;

  if not (public.can_manage_folders(f.department_id) or v_full) then
    raise exception 'You do not have permission to delete this folder' using errcode = '42501';
  end if;
  if v_docs > 0 and not (v_full or public.has_perm('document.delete')) then
    raise exception 'This folder holds % %, so only people who can delete documents can delete it',
      v_docs, case when v_docs = 1 then 'file' else 'files' end using errcode = '42501';
  end if;
  if v_docs > 0 and nullif(btrim(p_reason), '') is null then
    raise exception 'Give a reason' using errcode = '23514';
  end if;

  v_item := public.trash_new_item('folder', f.department_id, null, null, f.id, f.name,
                                  public.folder_path_text(f.parent_id), p_reason, v_docs, v_subs,
                                  jsonb_build_object('reference_id', f.reference_id));

  perform set_config('app.trash_op', 'on', true);
  update public.folders set trash_item_id = v_item where id = any(v_folders) and trash_item_id is null;
  update public.documents set trash_item_id = v_item where folder_id = any(v_folders) and trash_item_id is null;
  update public.document_versions v set trash_item_id = v_item
    from public.documents d
   where d.id = v.document_id and d.trash_item_id = v_item and v.trash_item_id is null;
  perform set_config('app.trash_op', 'off', true);

  perform public.trash_audit('trashed', v_item);
  return v_item;
end;
$$;

-- -----------------------------------------------------------------------------
-- Restoring
-- -----------------------------------------------------------------------------
-- By whoever deleted it, people who manage that department, or document.delete.
create or replace function public.restore_trash_item(p_item uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.trash_items;
  d public.documents;
  v_blocker text;
begin
  select * into t from public.trash_items where id = p_item for update;
  if not found or not (t.deleted_by = auth.uid() or public.has_perm('document.delete')
                       or public.can_create_documents(t.department_id) or public.can_manage_folders(t.department_id)) then
    raise exception 'This item is no longer in the Trash' using errcode = '42501';
  end if;

  -- What it sits in must be back first.
  if t.kind = 'folder' then
    select ti.name into v_blocker
    from public.folders f join public.folders p on p.id = f.parent_id join public.trash_items ti on ti.id = p.trash_item_id
    where f.id = t.folder_id;
  elsif t.kind = 'document' then
    select ti.name into v_blocker
    from public.folders f join public.trash_items ti on ti.id = f.trash_item_id
    where f.id = t.folder_id;
  else
    select * into d from public.documents where id = t.document_id for update;
    if d.trash_item_id is not null then
      select ti.name into v_blocker from public.trash_items ti where ti.id = d.trash_item_id;
    elsif d.current_version_id is distinct from (t.meta ->> 'reverted_to')::uuid
          or d.status::text is distinct from t.meta ->> 'status_after' then
      raise exception 'This document has changed since the file was deleted, so the file cannot be put back. Upload it again instead.'
        using errcode = '23514';
    end if;
  end if;
  if v_blocker is not null then
    raise exception 'Restore "%" first. It is also in the Trash.', v_blocker using errcode = '23514';
  end if;

  perform set_config('app.trash_op', 'on', true);
  update public.folders set trash_item_id = null where trash_item_id = t.id;
  update public.documents set trash_item_id = null where trash_item_id = t.id;
  update public.document_versions set trash_item_id = null where trash_item_id = t.id;
  if t.kind = 'version' then
    update public.document_review_steps s set state = (x ->> 'state')::public.review_state
      from jsonb_array_elements(t.meta -> 'steps') x
     where s.id = (x ->> 'id')::uuid;
    update public.documents
       set current_version_id = t.version_id, status = (t.meta ->> 'status_before')::public.document_status
     where id = t.document_id;
  end if;
  perform set_config('app.trash_op', 'off', true);

  perform public.trash_audit('restored', t.id);
  delete from public.trash_items where id = t.id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Removing for good
-- -----------------------------------------------------------------------------
-- Deletes the rows and returns the stored files, which the server then removes from
-- Storage. Items inside a purged folder or document go with it.
create or replace function public.trash_purge(p_item uuid)
returns text[]
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.trash_items;
  v_folders uuid[] := '{}';
  v_docs uuid[] := '{}';
  v_paths text[];
  r record;
begin
  select * into t from public.trash_items where id = p_item for update;
  if not found then
    return '{}';
  end if;

  perform public.trash_audit('purged', t.id);
  perform set_config('app.trash_op', 'on', true);

  if t.kind = 'version' then
    if exists (select 1 from public.kpi_entry_files where version_id = t.version_id) then
      raise exception 'This file is attached as KPI evidence, so it cannot be removed' using errcode = '23514';
    end if;
    select coalesce(array_agg(storage_path), '{}') into v_paths from public.document_versions where id = t.version_id;
    delete from public.document_review_steps where version_id = t.version_id;
    delete from public.document_versions where id = t.version_id;
  else
    if t.kind = 'folder' then
      with recursive sub as (
        select id from public.folders where id = t.folder_id
        union all
        select c.id from public.folders c join sub on c.parent_id = sub.id
      )
      select coalesce(array_agg(id), '{}') into v_folders from sub;
      select coalesce(array_agg(id), '{}') into v_docs from public.documents where folder_id = any(v_folders);
    else
      v_docs := array[t.document_id];
    end if;

    if exists (select 1 from public.kpi_entry_files where document_id = any(v_docs)) then
      raise exception 'A file here is attached as KPI evidence, so it cannot be removed' using errcode = '23514';
    end if;

    select coalesce(array_agg(storage_path), '{}') into v_paths from public.document_versions where document_id = any(v_docs);
    update public.documents set current_version_id = null where id = any(v_docs);
    delete from public.document_review_steps where document_id = any(v_docs);
    delete from public.document_versions where document_id = any(v_docs);
    update public.notifications set document_id = null where document_id = any(v_docs);
    delete from public.reference_ids where entity_type = 'document' and entity_id = any(v_docs);
    delete from public.documents where id = any(v_docs);
    for r in select id from public.folders where id = any(v_folders) order by depth desc loop
      delete from public.folders where id = r.id;
    end loop;
  end if;

  delete from public.trash_items
   where id = t.id or document_id = any(v_docs) or folder_id = any(v_folders);
  perform set_config('app.trash_op', 'off', true);
  return v_paths;
end;
$$;

create or replace function public.purge_trash_item(p_item uuid)
returns text[]
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.trash_items where id = p_item) then
    raise exception 'This item is no longer in the Trash' using errcode = '23503';
  end if;
  if not public.has_perm('document.delete') then
    raise exception 'Only people who can delete documents can remove items for good' using errcode = '42501';
  end if;
  return public.trash_purge(p_item);
end;
$$;

-- The daily job (service role). One failing item is reported and the rest still run.
create or replace function public.purge_due_trash()
returns table (item_id uuid, paths text[], error text)
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
begin
  for r in select t.id from public.trash_items t where t.purge_after <= now() order by t.purge_after loop
    continue when not exists (select 1 from public.trash_items t where t.id = r.id); -- went with a folder
    item_id := r.id;
    begin
      paths := public.trash_purge(r.id);
      error := null;
    exception when others then
      paths := '{}';
      error := sqlerrm;
    end;
    return next;
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- Grants
-- -----------------------------------------------------------------------------
revoke execute on function public.trash_guard() from public, anon, authenticated;
revoke execute on function public.folder_access_rank(public.folder_access) from public, anon;
revoke execute on function public.folder_grant_levels(uuid) from public, anon, authenticated;
revoke execute on function public.folder_grant_level_as(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.folder_path_text(uuid) from public, anon, authenticated;
revoke execute on function public.trash_new_item(public.trash_kind, uuid, uuid, uuid, uuid, text, text, text, int, int, jsonb) from public, anon, authenticated;
revoke execute on function public.trash_audit(text, uuid) from public, anon, authenticated;
revoke execute on function public.trash_check_window(timestamptz) from public, anon, authenticated;
revoke execute on function public.trash_purge(uuid) from public, anon, authenticated;
revoke execute on function public.purge_due_trash() from public, anon, authenticated;
revoke execute on function public.my_folder_grant_level(uuid) from public, anon;
revoke execute on function public.my_folder_grant_levels(uuid[]) from public, anon;
revoke execute on function public.trash_document(uuid, text) from public, anon;
revoke execute on function public.trash_version(uuid, text) from public, anon;
revoke execute on function public.trash_folder(uuid, text) from public, anon;
revoke execute on function public.restore_trash_item(uuid) from public, anon;
revoke execute on function public.purge_trash_item(uuid) from public, anon;

grant execute on function public.folder_access_rank(public.folder_access) to authenticated;
grant execute on function public.my_folder_grant_level(uuid) to authenticated;
grant execute on function public.my_folder_grant_levels(uuid[]) to authenticated;
grant execute on function public.trash_document(uuid, text) to authenticated;
grant execute on function public.trash_version(uuid, text) to authenticated;
grant execute on function public.trash_folder(uuid, text) to authenticated;
grant execute on function public.restore_trash_item(uuid) to authenticated;
grant execute on function public.purge_trash_item(uuid) to authenticated;
grant execute on function public.purge_due_trash() to service_role;
grant select, insert, update, delete on public.pending_file_removals to service_role;
