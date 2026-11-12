"use server"

import { redirect } from "next/navigation"
import { after } from "next/server"
import { z } from "zod"
import { createAdminClient } from "@/lib/supabase/admin"
import { createClient } from "@/lib/supabase/server"
import { getAppContext } from "@/lib/auth/session"
import { emailConfigured } from "@/lib/email/mailer"
import { sendPasswordResetEmail } from "@/lib/email/password-reset"
import { hashIp, requestMeta, siteUrl, verifyTurnstile } from "@/lib/verification/site"
import {
  changePasswordSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  safeNextPath,
  signInSchema,
} from "@/lib/validation/auth"

export type FormState = {
  error?: string
  fieldErrors?: Record<string, string[] | undefined>
}

export async function signIn(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = signInSchema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) return { fieldErrors: z.flattenError(parsed.error).fieldErrors }

  const supabase = await createClient()
  const { error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  })
  if (error) return { error: "Invalid email or password." }

  const { data: ctx } = await supabase.rpc("my_context")
  if (!ctx || !ctx.profile?.is_active) {
    await supabase.auth.signOut()
    return {
      error: ctx
        ? "Your account has been deactivated. Contact the administrator."
        : "Your account has not been set up yet. Contact the administrator.",
    }
  }

  await supabase.rpc("log_auth_event", { p_action: "login" })
  redirect(ctx.profile.must_change_password ? "/change-password" : safeNextPath(parsed.data.next))
}

export async function changePassword(_prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await getAppContext()
  if (!ctx) redirect("/login")

  const parsed = changePasswordSchema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) return { fieldErrors: z.flattenError(parsed.error).fieldErrors }

  const supabase = await createClient()

  // Supabase does not check the old password on update, so verify it first.
  const { error: verifyError } = await supabase.auth.signInWithPassword({
    email: ctx.user.email,
    password: parsed.data.currentPassword,
  })
  if (verifyError) return { fieldErrors: { currentPassword: ["Current password is incorrect"] } }

  const { error } = await supabase.auth.updateUser({ password: parsed.data.newPassword })
  if (error) return { error: error.message }

  await supabase.rpc("mark_password_changed")
  await supabase.rpc("log_auth_event", { p_action: "password_change" })
  redirect("/dashboard?notice=password-changed")
}

export type ResetRequestState = FormState & { sent?: boolean; attempt?: number }

const RESET_LIMIT_PER_EMAIL = 3 // emails an hour to one address
const RESET_LIMIT_PER_IP = 10 // requests an hour from one address

/** "Forgot password": always answers the same way, so it can't be used to find accounts. */
export async function requestPasswordReset(prev: ResetRequestState, formData: FormData): Promise<ResetRequestState> {
  const attempt = (prev.attempt ?? 0) + 1
  const parsed = forgotPasswordSchema.safeParse({ email: formData.get("email") })
  if (!parsed.success) return { attempt, fieldErrors: z.flattenError(parsed.error).fieldErrors }
  if (!emailConfigured()) {
    return { attempt, error: "Password reset by email is not set up yet. Ask the administrator to reset your password." }
  }

  const { ip } = await requestMeta()
  if (!(await verifyTurnstile(String(formData.get("captchaToken") ?? ""), ip))) {
    return { attempt, error: "Please complete the check below the email field and try again." }
  }

  const email = parsed.data.email
  const admin = createAdminClient()
  const emailHash = hashIp(`email:${email}`)
  const ipHash = hashIp(ip)
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString()
  const count = (column: "email_hash" | "ip_hash", value: string) =>
    admin.from("password_reset_requests").select("id", { count: "exact", head: true }).eq(column, value).gte("created_at", since)
  const [byEmail, byIp] = await Promise.all([count("email_hash", emailHash), count("ip_hash", ipHash)])
  if (byEmail.error || byIp.error) {
    console.error("[auth] password reset limits unavailable:", (byEmail.error ?? byIp.error)?.message)
    return { attempt, error: "Password reset is not available right now. Please try again later." }
  }
  if ((byIp.count ?? 0) >= RESET_LIMIT_PER_IP) {
    return { attempt, error: "Too many requests from this network. Please try again in an hour." }
  }
  await admin.from("password_reset_requests").insert({ email_hash: emailHash, ip_hash: ipHash })

  // Past the per-address limit the answer looks the same, but no more emails go out.
  if ((byEmail.count ?? 0) < RESET_LIMIT_PER_EMAIL) {
    const origin = await siteUrl()
    after(() => sendPasswordResetEmail(email, origin))
  }
  return { attempt, sent: true }
}

export type ResetPasswordState = FormState & { linkAccepted?: boolean; linkInvalid?: boolean }

/** Sets a new password from an emailed reset link. */
export async function resetPassword(prev: ResetPasswordState, formData: FormData): Promise<ResetPasswordState> {
  const parsed = resetPasswordSchema.safeParse(Object.fromEntries(formData))
  if (!parsed.success) return { linkAccepted: prev.linkAccepted, fieldErrors: z.flattenError(parsed.error).fieldErrors }

  const supabase = await createClient()
  if (parsed.data.token) {
    const { error } = await supabase.auth.verifyOtp({ type: "recovery", token_hash: parsed.data.token })
    if (error) return { linkInvalid: true, error: "This link has expired or has already been used. Request a new one." }
  } else {
    // The link was accepted on an earlier try that failed for another reason.
    const { data } = await supabase.auth.getClaims()
    if (!data?.claims?.sub) return { linkInvalid: true, error: "This link has expired or has already been used. Request a new one." }
  }

  const { data: ctx } = await supabase.rpc("my_context")
  if (!ctx?.profile?.is_active) {
    await supabase.auth.signOut()
    return { linkInvalid: true, error: "This account has been deactivated. Contact the administrator." }
  }

  const { error } = await supabase.auth.updateUser({ password: parsed.data.newPassword })
  if (error) {
    const message = /different from the old password/i.test(error.message)
      ? "Choose a password different from your current one."
      : error.message
    return { linkAccepted: true, fieldErrors: { newPassword: [message] } }
  }

  await supabase.rpc("mark_password_changed")
  await supabase.rpc("log_auth_event", { p_action: "password_change", p_meta: { via: "email_reset" } })
  // Anyone else signed in to this account is signed out.
  await supabase.auth.signOut({ scope: "others" })
  redirect("/dashboard?notice=password-changed")
}

export async function signOut() {
  const supabase = await createClient()
  await supabase.rpc("log_auth_event", { p_action: "logout" })
  await supabase.auth.signOut()
  redirect("/login")
}
