import "server-only"
import { createClient } from "@/lib/supabase/server"

export type TrashKind = "document" | "version" | "folder"

export type TrashRow = {
  id: string
  kind: TrashKind
  name: string
  location: string | null
  reason: string | null
  fileCount: number
  folderCount: number
  departmentId: string
  departmentName: string
  deletedBy: { id: string; fullName: string } | null
  deletedAt: string
  purgeAfter: string
}

type TrashDb = {
  id: string
  kind: TrashKind
  name: string
  location: string | null
  reason: string | null
  file_count: number
  folder_count: number
  department_id: string
  department: { name: string } | null
  deleter: { id: string; full_name: string } | null
  deleted_at: string
  purge_after: string
}

/** What the signed-in user can see in the Trash (RLS): their own deletes, their department's if they manage it, or all. */
export async function listTrash(limit = 500): Promise<TrashRow[]> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from("trash_items")
    .select(
      "id, kind, name, location, reason, file_count, folder_count, department_id, deleted_at, purge_after, department:departments(name), deleter:profiles!trash_items_deleted_by_fkey(id, full_name)"
    )
    .order("deleted_at", { ascending: false })
    .limit(limit)
  if (error) throw new Error(`Could not load the Trash: ${error.message}`)
  return ((data ?? []) as unknown as TrashDb[]).map((t) => ({
    id: t.id,
    kind: t.kind,
    name: t.name,
    location: t.location,
    reason: t.reason,
    fileCount: t.file_count,
    folderCount: t.folder_count,
    departmentId: t.department_id,
    departmentName: t.department?.name ?? "—",
    deletedBy: t.deleter ? { id: t.deleter.id, fullName: t.deleter.full_name } : null,
    deletedAt: t.deleted_at,
    purgeAfter: t.purge_after,
  }))
}
