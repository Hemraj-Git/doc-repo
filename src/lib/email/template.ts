/**
 * The one email layout: a heading, a few lines of text and a button. Returns HTML (inline
 * styles, table layout, for email clients) and a plain-text version. No server-only
 * imports, so tests can load it.
 */
export type EmailContent = {
  /** Shown above the card, e.g. the institute's name. */
  organisation: string
  greeting: string
  heading: string
  lines: string[]
  button: { label: string; url: string }
  /** Small print under the card. */
  footer: string
}

const BRAND = "#1447e6"

export function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

/** Only http(s) links are put in a button. */
function safeUrl(url: string) {
  return /^https?:\/\//i.test(url) ? url : "#"
}

export function renderEmail(c: EmailContent): { html: string; text: string } {
  const url = safeUrl(c.button.url)
  const paragraphs = c.lines
    .filter(Boolean)
    .map((line) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.55;color:#334155">${escapeHtml(line)}</p>`)
    .join("")

  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(c.heading)}</title></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:24px 12px">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
<tr><td style="padding:0 4px 12px;font-size:13px;color:#64748b">
<span style="font-weight:700;color:${BRAND};font-size:16px">CGMatrix</span>&nbsp;&nbsp;·&nbsp;&nbsp;${escapeHtml(c.organisation)}
</td></tr>
<tr><td style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:28px 24px">
<p style="margin:0 0 16px;font-size:15px;color:#334155">${escapeHtml(c.greeting)}</p>
<h1 style="margin:0 0 14px;font-size:20px;line-height:1.35;color:#0f172a">${escapeHtml(c.heading)}</h1>
${paragraphs}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:20px 0 8px"><tr>
<td style="border-radius:8px;background:${BRAND}">
<a href="${escapeHtml(url)}" style="display:inline-block;padding:11px 20px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px">${escapeHtml(c.button.label)}</a>
</td></tr></table>
<p style="margin:12px 0 0;font-size:12px;line-height:1.5;color:#64748b">If the button does not work, copy this link into your browser:<br><a href="${escapeHtml(url)}" style="color:${BRAND};word-break:break-all">${escapeHtml(url)}</a></p>
</td></tr>
<tr><td style="padding:14px 4px 0;font-size:12px;line-height:1.5;color:#94a3b8">${escapeHtml(c.footer)}<br>CGMatrix · Compliance and Governance Matrix · A product of PMV</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`

  const text = [
    `CGMatrix · ${c.organisation}`,
    "",
    c.greeting,
    "",
    c.heading,
    "",
    ...c.lines.filter(Boolean),
    "",
    `${c.button.label}: ${url}`,
    "",
    "--",
    c.footer,
  ].join("\n")

  return { html, text }
}
