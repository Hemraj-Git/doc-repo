import "server-only"
import { firstName } from "@/lib/names"
import { createAdminClient } from "@/lib/supabase/admin"
import { emailConfigured, sendEmail } from "./mailer"
import { renderEmail } from "./template"

/**
 * Sends the queued notification emails (assignments, review requests, send-backs —
 * see supabase/migrations/20261112000002_email.sql). Called after page renders, so
 * anything queued goes out as soon as anyone uses the app. One run at a time per
 * server; a call during a run triggers one more run afterwards.
 */
let running: Promise<void> | null = null
let again = false

export function sendQueuedEmails(siteUrl: string): Promise<void> {
  if (!emailConfigured()) return Promise.resolve()
  if (running) {
    again = true
    return running
  }
  running = (async () => {
    try {
      do {
        again = false
        await sendBatch(siteUrl)
      } while (again)
    } catch (e) {
      console.error("[email] queue run failed:", e instanceof Error ? e.message : e)
    } finally {
      running = null
    }
  })()
  return running
}

type Claimed = {
  id: string
  email: string
  full_name: string
  type: string
  title: string
  body: string | null
  link: string | null
  actor_name: string | null
}

const BUTTON: Record<string, string> = {
  upload_requested: "Open the document",
  review_requested: "Review it",
  changes_requested: "See what to change",
  kpi_to_fill: "Open your KPI",
  kpi_to_review: "Review it",
  kpi_to_score: "Score it",
}

async function sendBatch(siteUrl: string) {
  const admin = createAdminClient()
  for (let round = 0; round < 10; round++) {
    const { data, error } = await admin.rpc("claim_notification_emails", { p_limit: 25 })
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as Claimed[]
    if (rows.length === 0) return

    const { data: settings } = await admin.from("institute_settings").select("institute_name").maybeSingle()
    const organisation = (settings?.institute_name as string | undefined) ?? "Your institute"

    for (const n of rows) {
      const path = n.link && n.link.startsWith("/") && !n.link.startsWith("//") ? n.link : "/tasks"
      const { html, text } = renderEmail({
        organisation,
        greeting: `Hi ${firstName(n.full_name)},`,
        heading: n.title,
        lines: [n.body ?? "", n.actor_name ? `From: ${n.actor_name}` : ""],
        button: { label: BUTTON[n.type] ?? "Open in CGMatrix", url: `${siteUrl}${path}` },
        footer: `You received this because of work assigned to you at ${organisation}. All your notifications are also in CGMatrix under the bell icon.`,
      })
      let ok = true
      let message: string | null = null
      try {
        await sendEmail({ to: n.email, subject: n.title, html, text })
      } catch (e) {
        ok = false
        message = e instanceof Error ? e.message : String(e)
        console.error(`[email] could not send notification ${n.id}:`, message)
      }
      await admin.rpc("finish_notification_email", { p_id: n.id, p_ok: ok, p_error: message })
    }
    if (rows.length < 25) return
  }
}
