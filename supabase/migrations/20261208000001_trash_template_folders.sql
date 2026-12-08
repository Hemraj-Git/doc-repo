-- Folders created from a template can be deleted (to the Trash) when nothing in them
-- recurs, such as an employee folder made from an "Employee" layout template.
--   * The whole folder goes, with its sub-folders, files and the template's requirements.
--     Its link to the template is put on hold: template updates, dates and Close skip it,
--     and it drops out of the template's list and tracking.
--   * Restore brings the link back; removing it for good deletes the link.
--   * The layout's own sub-folders can't be deleted alone, and recurring stays blocked.

alter table public.template_instances
  add column if not exists trash_item_id uuid references public.trash_items (id) on delete set null;
create index if not exists template_instances_trash_idx on public.template_instances (trash_item_id)
  where trash_item_id is not null;

-- Hidden while in the Trash, like its folder.
alter policy template_instances_select on public.template_instances using (
  trash_item_id is null
  and (
    exists (select 1 from public.folders f where f.id = root_folder_id and public.can_see_department(f.department_id))
    or root_folder_id in (select public.my_readable_folder_ids())
  )
);

create or replace function public.set_instance_status(p_instance uuid, p_active boolean)
returns int language plpgsql security definer set search_path = public set timezone = 'Asia/Kolkata'
as $$
declare
  inst public.template_instances;
  v_dept uuid;
  v_ids uuid[];
  v_series uuid;
  v_created int := 0;
begin
  select * into inst from public.template_instances where id = p_instance for update;
  if inst.trash_item_id is not null then
    raise exception '"%" is in the Trash. Restore it first.', inst.name using errcode = '23514';
  end if;
  select department_id into v_dept from public.folders where id = inst.root_folder_id;
  if inst.id is null or not (public.can_manage_folders(v_dept) and public.can_create_documents(v_dept)) then
    raise exception 'You do not have permission to change this folder' using errcode = '42501';
  end if;
  if p_active and inst.parent_instance_id is not null
     and exists (select 1 from public.template_instances where id = inst.parent_instance_id and status <> 'active') then
    raise exception 'Reopen the folder it belongs to first' using errcode = '23514';
  end if;

  with recursive tree as (
    select id from public.template_instances where id = p_instance
    union all
    select c.id from public.template_instances c join tree t on c.parent_instance_id = t.id
  )
  select array_agg(id) into v_ids from tree;

  update public.template_instances
     set status = case when p_active then 'active' else 'closed' end
   where id = any (v_ids) and status <> case when p_active then 'active' else 'closed' end;

  if p_active then
    for v_series in select id from public.recurring_series where instance_id = any (v_ids) and not is_paused loop
      perform public.skip_missed_periods(v_series);
      v_created := v_created + public.generate_series_due(v_series, current_date);
    end loop;
  end if;
  return v_created;
end;
$$;

create or replace function public.set_instance_dates(p_instance uuid, p_start date, p_end date)
returns int language plpgsql security definer set search_path = public set timezone = 'Asia/Kolkata'
as $$
declare
  inst public.template_instances;
  v_dept uuid;
  v_ids uuid[];
  v_series uuid;
  v_created int := 0;
begin
  select * into inst from public.template_instances where id = p_instance for update;
  if inst.trash_item_id is not null then
    raise exception '"%" is in the Trash. Restore it first.', inst.name using errcode = '23514';
  end if;
  select department_id into v_dept from public.folders where id = inst.root_folder_id;
  if inst.id is null or not (public.can_manage_folders(v_dept) and public.can_create_documents(v_dept)) then
    raise exception 'You do not have permission to change this folder' using errcode = '42501';
  end if;
  if p_start is null then
    raise exception 'Enter the start date' using errcode = '23514';
  end if;
  if p_end is not null and p_end < p_start then
    raise exception 'The end date must be after the start date' using errcode = '23514';
  end if;

  with recursive tree as (
    select id from public.template_instances where id = p_instance
    union all
    select c.id from public.template_instances c join tree t on c.parent_instance_id = t.id
      where c.start_date = inst.start_date and c.end_date is not distinct from inst.end_date
  )
  select array_agg(id) into v_ids from tree;

  update public.template_instances set start_date = p_start, end_date = p_end where id = any (v_ids);

  update public.recurring_series
     set start_date = case when start_date = inst.start_date then p_start else start_date end,
         end_date = case when end_date is not distinct from inst.end_date then p_end else end_date end,
         last_period_end = case when p_start < inst.start_date and last_period_end is not null
                                then least(last_period_end, p_start - 1) else last_period_end end
   where instance_id = any (v_ids);

  if inst.status = 'active' then
    for v_series in select id from public.recurring_series where instance_id = any (v_ids) and not is_paused loop
      v_created := v_created + public.generate_series_due(v_series, current_date);
    end loop;
  end if;
  return v_created;
end;
$$;

create or replace function public.push_template_updates(p_instance uuid)
returns int language plpgsql security definer set search_path = public set timezone = 'Asia/Kolkata'
as $$
declare
  inst public.template_instances;
  t public.templates;
  v_dept uuid;
  v_added int;
begin
  if not public.has_perm('template.manage') then
    raise exception 'You do not have permission to update instances' using errcode = '42501';
  end if;
  select * into inst from public.template_instances where id = p_instance for update;
  if inst.trash_item_id is not null then
    raise exception '"%" is in the Trash. Restore it first.', inst.name using errcode = '23514';
  end if;
  select * into t from public.templates where id = inst.template_id;
  if inst.id is null or t.id is null then
    raise exception 'Instance not found' using errcode = '23503';
  end if;
  if inst.status <> 'active' then
    raise exception '"%" is closed', inst.name using errcode = '23514';
  end if;
  select department_id into v_dept from public.folders where id = inst.root_folder_id;

  v_added := public.push_nodes(t.id, null, inst.root_folder_id, inst.id, v_dept, inst.slot_owner_id, inst.start_date, inst.end_date);
  update public.template_instances set template_version = t.version where id = inst.id and template_version <> t.version;
  return v_added;
end;
$$;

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
  v_instances uuid[];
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
  -- A folder made from a template goes as a whole; the folders of its layout can't go alone
  -- (a template update would add them back), and anything recurring stays.
  if f.template_instance_id is not null
     and not exists (select 1 from public.template_instances where root_folder_id = f.id) then
    raise exception 'This folder is part of a template''s layout, so it can''t be deleted on its own. Delete the whole folder that was created from the template instead.'
      using errcode = '23514';
  end if;
  select coalesce(array_agg(id), '{}') into v_instances from public.template_instances where root_folder_id = any(v_folders);
  if exists (select 1 from public.recurring_series where folder_id = any(v_folders) or instance_id = any(v_instances)) then
    raise exception 'This folder holds recurring requirements from a template, so it can''t be deleted. Close it instead.'
      using errcode = '23514';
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
  update public.template_instances set trash_item_id = v_item where id = any(v_instances) and trash_item_id is null;
  update public.documents set trash_item_id = v_item where folder_id = any(v_folders) and trash_item_id is null;
  update public.document_versions v set trash_item_id = v_item
    from public.documents d
   where d.id = v.document_id and d.trash_item_id = v_item and v.trash_item_id is null;
  perform set_config('app.trash_op', 'off', true);

  perform public.trash_audit('trashed', v_item);
  return v_item;
end;
$$;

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
  update public.template_instances set trash_item_id = null where trash_item_id = t.id;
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
  v_instances uuid[] := '{}';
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
    select coalesce(array_agg(id), '{}') into v_instances from public.template_instances where root_folder_id = any(v_folders);
    if cardinality(v_instances) > 0 then
      update public.folders set template_instance_id = null where template_instance_id = any(v_instances);
      update public.documents set template_instance_id = null where template_instance_id = any(v_instances);
      update public.template_instances set parent_instance_id = null
       where parent_instance_id = any(v_instances) and not (id = any(v_instances));
      delete from public.template_instances where id = any(v_instances);
    end if;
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
