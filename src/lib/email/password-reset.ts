import "server-only"
import { createAdminClient } from "@/lib/supabase/admin"
import { firstName } from "@/lib/names"
import { sendEmail } from "./mailer"
import { renderEmail } from "./template"

/**
 * Emails a one-time password-reset link, if `email` belongs to an active user. Runs after the
 * response, so the requester can't tell from the timing whether an account exists. The link
 * carries Supabase's hashed recovery token to our /reset-password page, which checks it only
 * when the new password is submitted (so email link scanners can't use it up).
 */
export async function sendPasswordResetEmail(email: string, siteUrl: string) {
  try {
    const admin = createAdminClient()
    const { data: profile } = await admin.from("profiles").select("full_name, is_active").eq("email", email).maybeSingle()
    if (!profile?.is_active) return

    const { data, error } = await admin.auth.admin.generateLink({ type: "recovery", email })
    const token = data?.properties?.hashed_token
    if (error || !token) {
      console.error("[email] could not create a reset link:", error?.message ?? "no token")
      return
    }

    const { data: settings } = await admin.from("institute_settings").select("institute_name").maybeSingle()
    const organisation = (settings?.institute_name as string | undefined) ?? "Your institute"
    const name = String(profile.full_name ?? "")
    const { html, text } = renderEmail({
      organisation,
      greeting: `Hi ${name ? firstName(name) : "there"},`,
      heading: "Reset your CGMatrix password",
      lines: [
        "We received a request to reset the password for your CGMatrix account.",
        "The link works once and expires in 1 hour. If you didn't ask for this, ignore this email — your password stays the same.",
      ],
      button: { label: "Choose a new password", url: `${siteUrl}/reset-password?token=${encodeURIComponent(token)}` },
      footer: `Sent because someone asked to reset the password for ${email} at ${organisation}.`,
    })
    await sendEmail({ to: email, subject: "Reset your CGMatrix password", html, text })
  } catch (e) {
    console.error("[email] password reset email failed:", e instanceof Error ? e.message : e)
  }
}
