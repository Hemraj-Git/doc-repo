"use client"

import { useActionState } from "react"
import { CircleAlert, Loader2, MailCheck } from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { FormField } from "@/components/form-field"
import { TurnstileField } from "@/components/turnstile"
import { requestPasswordReset, type ResetRequestState } from "../actions"

export function ForgotPasswordForm({ siteKey }: { siteKey: string }) {
  const [state, action, pending] = useActionState<ResetRequestState, FormData>(requestPasswordReset, {})

  if (state.sent) {
    return (
      <Alert>
        <MailCheck />
        <AlertDescription>
          If an account uses that email, a link to reset the password is on its way. It expires in 1 hour. Check your spam folder if
          it doesn&apos;t arrive in a few minutes.
        </AlertDescription>
      </Alert>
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
      <FormField
        name="email"
        label="Email"
        type="email"
        autoComplete="username"
        placeholder="name@institute.edu"
        required
        autoFocus
        errors={state.fieldErrors?.email}
      />
      <TurnstileField siteKey={siteKey} resetKey={state.attempt} />
      <Button type="submit" size="lg" disabled={pending}>
        {pending && <Loader2 className="animate-spin" />}
        Send reset link
      </Button>
    </form>
  )
}
