import type { Metadata } from "next"
import Link from "@/components/intent-link"
import { buttonVariants } from "@/components/ui/button"
import { ResetPasswordForm } from "./reset-password-form"

export const metadata: Metadata = { title: "Choose a new password", referrer: "no-referrer" }

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { token } = await searchParams
  const value = typeof token === "string" && /^[A-Za-z0-9_-]{10,200}$/.test(token) ? token : null

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Choose a new password</h1>
        <p className="text-sm text-muted-foreground">
          {value ? "Enter a new password for your CGMatrix account." : "This reset link is incomplete or has expired."}
        </p>
      </div>
      {value ? (
        <ResetPasswordForm token={value} />
      ) : (
        <Link href="/forgot-password" className={buttonVariants({ size: "lg", className: "w-full" })}>
          Request a new link
        </Link>
      )}
    </div>
  )
}
