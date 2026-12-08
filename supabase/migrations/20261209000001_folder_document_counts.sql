-- Document counts for the folder table: each folder's own documents plus everything in
-- its sub-folders, however deep.
--   Uploaded = a file is there (in review, changes requested, approved)
--   Pending  = waiting for upload
--   Not applicable is left out, so total = uploaded + pending.
-- SECURITY INVOKER: the usual access rules apply, so people count only the folders and
-- documents they can see, and the Trash and KPI folders stay out.

create or replace function public.folder_document_counts(p_folder_ids uuid[])
returns table (folder_id uuid, total int, uploaded int, pending int)
language sql
stable
security invoker
set search_path = public
as $$
  with recursive tree (top_id, id) as (
    select f.id, f.id from public.folders f where f.id = any (p_folder_ids)
    union all
    select t.top_id, c.id from public.folders c join tree t on c.parent_id = t.id
  ),
  counted as (
    select t.top_id,
           count(*) filter (where d.status <> 'not_applicable')::int as total,
           count(*) filter (where d.status in ('in_review', 'changes_requested', 'approved'))::int as uploaded,
           count(*) filter (where d.status = 'pending_upload')::int as pending
    from tree t
    join public.documents d on d.folder_id = t.id
    group by t.top_id
  )
  select ids.id, coalesce(c.total, 0), coalesce(c.uploaded, 0), coalesce(c.pending, 0)
  from unnest(p_folder_ids) as ids (id)
  left join counted c on c.top_id = ids.id;
$$;

revoke execute on function public.folder_document_counts(uuid[]) from public, anon;
grant execute on function public.folder_document_counts(uuid[]) to authenticated;
