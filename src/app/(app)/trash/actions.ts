"use server"

import { revalidatePath } from "next/cache"
import { fromDbError, ok, type ActionResult } from "@/lib/actions"
import { requireAppContext } from "@/lib/auth/session"
import { createClient } from "@/lib/supabase/server"
import { removeStoredFiles } from "@/lib/trash"

/** Puts an item back exactly where it was. */
export async function restoreTrashItem(itemId: string): Promise<ActionResult> {
  await requireAppContext()
  const supabase = await createClient()
  const { error } = await supabase.rpc("restore_trash_item", { p_item: itemId })
  if (error) return fromDbError(error)
  revalidatePath("/", "layout")
  return ok()
}

/** Removes an item and its files for good (document.delete only; the database checks). */
export async function purgeTrashItem(itemId: string): Promise<ActionResult<{ files: number }>> {
  await requireAppContext()
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("purge_trash_item", { p_item: itemId })
  if (error) return fromDbError(error)
  const paths = (data ?? []) as string[]
  await removeStoredFiles(paths)
  revalidatePath("/trash")
  return ok({ files: paths.length })
}
