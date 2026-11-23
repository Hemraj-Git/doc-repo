"use client"

import { useActionState } from "react"
import Link from "@/components/intent-link"
import { CircleAlert, Loader2 } from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import { FormField } from "@/components/form-field"
import { resetPassword, type ResetPasswordState } from "../actions"

export function ResetPasswordForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState<ResetPasswordState, FormData>(resetPassword, {})

  if (state.linkInvalid) {
    return (
      <div className="grid gap-4">
        <Alert variant="destructive">
          <CircleAlert />
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
        <Link href="/forgot-password" className={buttonVariants({ size: "lg" })}>
          Request a new link
        </Link>
      </div>
    )
  }

  return (
    <form action={action} className="grid gap-4" noValidate>
      {state.error && (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      )}
      {/* Once the link has been accepted, later tries use the session it started. */}
      <input type="hidden" name="token" value={state.linkAccepted ? "" : token} />
      <FormField
        name="newPassword"
        label="New password"
        type="password"
        autoComplete="new-password"
        required
        autoFocus
        hint="At least 8 characters, with upper- and lowercase letters and a digit."
        errors={state.fieldErrors?.newPassword}
      />
      <FormField
        name="confirmPassword"
        label="Confirm new password"
        type="password"
        autoComplete="new-password"
        required
        errors={state.fieldErrors?.confirmPassword}
      />
      <Button type="submit" size="lg" disabled={pending} className="mt-2">
        {pending && <Loader2 className="animate-spin" />}
        Set new password
      </Button>
    </form>
  )
}
