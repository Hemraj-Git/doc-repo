/**
 * One CSV cell, safe to open in Excel.
 *
 * Text that starts with = + - @ (or a tab / carriage return) would run as a formula in
 * Excel, so it gets a leading ' and shows as plain text. This matters because exports
 * include text typed by others, such as names entered on the public verification page.
 * Real numbers are passed as numbers and left alone, so a negative value stays a number.
 */
export function csvCell(value: unknown): string {
  if (value == null) return ""
  if (typeof value === "number" || typeof value === "bigint") return String(value)
  let s = typeof value === "string" ? value : typeof value === "boolean" ? String(value) : JSON.stringify(value)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
