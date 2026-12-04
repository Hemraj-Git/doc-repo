import "server-only"
import { createAdminClient } from "@/lib/supabase/admin"
import { DOCUMENTS_BUCKET } from "@/lib/uploads"

const CHUNK = 100

/**
 * Removes stored files after their rows were purged. Files that can't be removed now
 * are queued in pending_file_removals and retried by the daily job, so a Storage hiccup
 * never leaves the database and Storage out of step for long.
 */
export async function removeStoredFiles(paths: string[]): Promise<{ removed: number; queued: number }> {
  const admin = createAdminClient()
  let removed = 0
  let queued = 0
  for (let i = 0; i < paths.length; i += CHUNK) {
    const chunk = paths.slice(i, i + CHUNK)
    const { error } = await admin.storage.from(DOCUMENTS_BUCKET).remove(chunk)
    if (!error) {
      removed += chunk.length
      continue
    }
    queued += chunk.length
    const { error: queueError } = await admin
      .from("pending_file_removals")
      .upsert(chunk.map((path) => ({ bucket: DOCUMENTS_BUCKET, path, last_error: error.message })), { onConflict: "bucket,path" })
    if (queueError) console.error("Could not queue file removals", queueError.message, chunk)
  }
  return { removed, queued }
}

/** Retries files that could not be removed earlier. */
export async function retryPendingRemovals(): Promise<{ removed: number; failed: number }> {
  const admin = createAdminClient()
  const { data, error } = await admin.from("pending_file_removals").select("bucket, path, attempts").limit(500)
  if (error || !data?.length) return { removed: 0, failed: 0 }

  let removed = 0
  let failed = 0
  const byBucket = new Map<string, { path: string; attempts: number }[]>()
  for (const r of data as { bucket: string; path: string; attempts: number }[]) {
    byBucket.set(r.bucket, [...(byBucket.get(r.bucket) ?? []), r])
  }
  for (const [bucket, rows] of byBucket) {
    for (let i = 0; i < rows.length; i += CHUNK) {
      const chunk = rows.slice(i, i + CHUNK)
      const paths = chunk.map((r) => r.path)
      const { error: removeError } = await admin.storage.from(bucket).remove(paths)
      if (!removeError) {
        await admin.from("pending_file_removals").delete().eq("bucket", bucket).in("path", paths)
        removed += chunk.length
      } else {
        failed += chunk.length
        for (const r of chunk) {
          await admin
            .from("pending_file_removals")
            .update({ attempts: r.attempts + 1, last_error: removeError.message })
            .eq("bucket", bucket)
            .eq("path", r.path)
        }
      }
    }
  }
  return { removed, failed }
}

export type PurgeRunResult = { items: number; files: number; queued: number; errors: { itemId: string; error: string }[] }

/** The daily job: removes everything past its time in the Trash, then its files. */
export async function purgeDueTrash(): Promise<PurgeRunResult> {
  const admin = createAdminClient()
  const { data, error } = await admin.rpc("purge_due_trash")
  if (error) throw new Error(`Could not purge the Trash: ${error.message}`)

  const rows = (data ?? []) as { item_id: string; paths: string[] | null; error: string | null }[]
  const paths = rows.flatMap((r) => r.paths ?? [])
  const { queued } = await removeStoredFiles(paths)
  await retryPendingRemovals()
  return {
    items: rows.filter((r) => !r.error).length,
    files: paths.length,
    queued,
    errors: rows.filter((r) => r.error).map((r) => ({ itemId: r.item_id, error: r.error! })),
  }
}
