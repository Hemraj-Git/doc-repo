import "server-only"
import { cache } from "react"
import { supabaseEnv } from "@/lib/config"
import { createClient } from "@/lib/supabase/server"

export type InstituteSettings = {
  instituteName: string
  address: string | null
  contactEmail: string | null
  academicYearStartMonth: number
  logoPath: string | null
  /** Square logo for the collapsed sidebar. */
  logoShortPath: string | null
  /** Uploaders may delete their own file this long after uploading; 0 = never. */
  uploadDeleteWindowHours: number
  /** Deleted items stay in the Trash this long. */
  trashRetentionDays: number
  /** "Students & certificates" is on. */
  studentsEnabled: boolean
  updatedAt: string
}

/** The single institute settings row. Cached per request. */
export const getInstituteSettings = cache(async (): Promise<InstituteSettings> => {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from("institute_settings")
    .select("*") // "*" so a missing optional column (logo_short_path before its migration) is not an error
    .maybeSingle()
  if (error) throw new Error(`Could not load institute settings: ${error.message}`)
  const s = (data ?? {}) as {
    institute_name?: string
    address?: string | null
    contact_email?: string | null
    academic_year_start_month?: number
    logo_path?: string | null
    logo_short_path?: string | null
    upload_delete_window_hours?: number
    trash_retention_days?: number
    students_enabled?: boolean
    updated_at?: string
  }
  return {
    instituteName: s.institute_name ?? "Marine Institute",
    address: s.address ?? null,
    contactEmail: s.contact_email ?? null,
    academicYearStartMonth: s.academic_year_start_month ?? 7,
    logoPath: s.logo_path ?? null,
    logoShortPath: s.logo_short_path ?? null,
    uploadDeleteWindowHours: s.upload_delete_window_hours ?? 24,
    trashRetentionDays: s.trash_retention_days ?? 30,
    studentsEnabled: s.students_enabled ?? true,
    updatedAt: s.updated_at ?? new Date(0).toISOString(),
  }
})

/** Public URL of a file in the branding bucket. */
export function brandingUrl(path: string | null) {
  return path ? `${supabaseEnv().url}/storage/v1/object/public/branding/${path}` : null
}
