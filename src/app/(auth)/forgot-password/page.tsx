import type { Metadata } from "next"
import Link from "@/components/intent-link"
import { connection } from "next/server"
import { ArrowLeft } from "lucide-react"
import { emailConfigured } from "@/lib/email/mailer"
import { turnstileSiteKey } from "@/lib/verification/site"
import { ForgotPasswordForm } from "./forgot-password-form"

export const metadata: Metadata = { title: "Forgot password" }

export default async function ForgotPasswordPage() {
  // Read the email settings per request, not at build time.
  await connection()
  const siteKey = turnstileSiteKey()
  const available = emailConfigured() && Boolean(siteKey)

  return (
    <div className="space-y-6">
      <Link href="/login" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Back to sign in
      </Link>
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Forgot your password?</h1>
        <p className="text-sm text-muted-foreground">
          {available
            ? "Enter the email you sign in with and we'll send you a link to choose a new password."
            : "Ask the administrator to reset your password."}
        </p>
      </div>
      {available && siteKey && <ForgotPasswordForm siteKey={siteKey} />}
    </div>
  )
}
