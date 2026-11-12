import "server-only"
import nodemailer, { type Transporter } from "nodemailer"

/**
 * Outgoing email over SMTP. Works with any provider that offers SMTP (Resend, Brevo,
 * Amazon SES, Google Workspace, Microsoft 365, Zoho …). Configure in .env.local:
 *   SMTP_HOST, SMTP_PORT (587 or 465), SMTP_USER, SMTP_PASSWORD, EMAIL_FROM
 * Without SMTP_HOST and EMAIL_FROM, email is off and nothing is sent.
 */
export function emailConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.EMAIL_FROM)
}

let transporter: Transporter | null = null

function transport() {
  if (!transporter) {
    const port = Number(process.env.SMTP_PORT || 587)
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      requireTLS: port !== 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD ?? "" } : undefined,
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 30_000,
    })
  }
  return transporter
}

export type OutgoingEmail = { to: string; subject: string; html: string; text: string }

export async function sendEmail(email: OutgoingEmail) {
  if (!emailConfigured()) throw new Error("Email is not set up (SMTP_HOST and EMAIL_FROM are missing).")
  await transport().sendMail({ from: process.env.EMAIL_FROM, ...email })
}
