"use server"

import { randomUUID } from "node:crypto"
import { revalidatePath } from "next/cache"
import { fail, fromDbError, invalid, ok, type ActionResult } from "@/lib/actions"
import { hasPerm } from "@/lib/auth/permissions"
import { requireAppContext } from "@/lib/auth/session"
import { createAdminClient } from "@/lib/supabase/admin"
import { createClient } from "@/lib/supabase/server"
import {
  instituteSettingsSchema,
  trashSettingsSchema,
  type InstituteSettingsInput,
  type TrashSettingsInput,
} from "@/lib/validation/settings"

export async function updateInstituteSettings(input: InstituteSettingsInput): Promise<ActionResult> {
  const ctx = await requireAppContext()
  if (!hasPerm(ctx, "settings.manage")) return fail("You do not have permission to change institute settings.")
  const parsed = instituteSettingsSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)

  const v = parsed.data
  const supabase = await createClient()
  const { error, count } = await supabase
    .from("institute_settings")
    .update(
      {
        institute_name: v.instituteName,
        address: v.address,
        contact_email: v.contactEmail,
        academic_year_start_month: v.academicYearStartMonth,
      },
      { count: "exact" }
    )
    .eq("id", true)
  if (error) return fromDbError(error)
  if (!count) return fail("Settings could not be saved.")

  revalidatePath("/", "layout")
  return ok()
}

export async function updateTrashSettings(input: TrashSettingsInput): Promise<ActionResult> {
  const ctx = await requireAppContext()
  if (!hasPerm(ctx, "settings.manage")) return fail("You do not have permission to change institute settings.")
  const parsed = trashSettingsSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)

  const supabase = await createClient()
  const { error, count } = await supabase
    .from("institute_settings")
    .update(
      { upload_delete_window_hours: parsed.data.deleteWindowHours, trash_retention_days: parsed.data.trashRetentionDays },
      { count: "exact" }
    )
    .eq("id", true)
  if (error) return fromDbError(error)
  if (!count) return fail("Settings could not be saved.")

  revalidatePath("/admin/settings")
  return ok()
}

/** Turns "Students & certificates" on or off. Records are kept either way. */
export async function setStudentsEnabled(enabled: boolean): Promise<ActionResult> {
  const ctx = await requireAppContext()
  if (!hasPerm(ctx, "settings.manage")) return fail("You do not have permission to change institute settings.")

  const supabase = await createClient()
  const { error, count } = await supabase
    .from("institute_settings")
    .update({ students_enabled: enabled }, { count: "exact" })
    .eq("id", true)
  if (error) return fromDbError(error)
  if (!count) return fail("Settings could not be saved.")

  revalidatePath("/", "layout")
  return ok()
}

const MAX_LOGO_BYTES = 800 * 1024
const SHORT_LOGO_NOT_READY = "The short logo needs a one-time database update before it can be saved. Please contact support."
const missingColumn = (e: { code?: string; message?: string }) =>
  e.code === "PGRST204" || e.code === "42703" || /logo_short_path/.test(e.message ?? "")

/**
 * Uploads (file) or removes (no file) an institute logo. kind "full" is the main logo (sidebar,
 * verification portal and slips); kind "short" is the square logo for the collapsed sidebar.
 */
export async function setInstituteLogo(formData: FormData): Promise<ActionResult> {
  const ctx = await requireAppContext()
  if (!hasPerm(ctx, "settings.manage")) return fail("You do not have permission to change institute settings.")
  const file = formData.get("logo")
  const column = formData.get("kind") === "short" ? "logo_short_path" : "logo_path"
  const supabase = await createClient()
  const storage = createAdminClient().storage.from("branding")
  const { data: current, error: readError } = await supabase.from("institute_settings").select(column).eq("id", true).maybeSingle()
  if (readError) return fail(missingColumn(readError) ? SHORT_LOGO_NOT_READY : `Could not load settings: ${readError.message}`)

  let path: string | null = null
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_LOGO_BYTES) return fail("The logo can be at most 800 KB.")
    const bytes = new Uint8Array(await file.arrayBuffer())
    const ext = bytes[0] === 0x89 && bytes[1] === 0x50 ? "png" : bytes[0] === 0xff && bytes[1] === 0xd8 ? "jpg" : null
    if (!ext) return fail("Use a PNG or JPEG image.")
    path = `${column === "logo_short_path" ? "logo-short" : "logo"}-${randomUUID()}.${ext}`
    const { error } = await storage.upload(path, bytes, { contentType: ext === "png" ? "image/png" : "image/jpeg", cacheControl: "31536000" })
    if (error) return fail(`Could not upload the logo: ${error.message}`)
  }

  const { error, count } = await supabase.from("institute_settings").update({ [column]: path }, { count: "exact" }).eq("id", true)
  if (error || !count) {
    if (path) await storage.remove([path])
    if (error && missingColumn(error)) return fail(SHORT_LOGO_NOT_READY)
    return error ? fromDbError(error) : fail("Settings could not be saved.")
  }
  const previous = (current as Record<string, unknown> | null)?.[column]
  if (typeof previous === "string" && previous) await storage.remove([previous])
  revalidatePath("/", "layout")
  return ok()
}
