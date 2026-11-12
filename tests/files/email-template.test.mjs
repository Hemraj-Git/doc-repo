import { test } from "node:test"
import assert from "node:assert/strict"
import { renderEmail } from "../../src/lib/email/template.ts"

const base = {
  organisation: "School of Maritime Studies",
  greeting: "Hi Asha,",
  heading: "Review requested: Lesson plan",
  lines: ["Please review the lesson plan.", ""],
  button: { label: "Review it", url: "https://app.example.com/documents/1" },
  footer: "Footer text",
}

test("renders heading, lines, button and a plain-text version", () => {
  const { html, text } = renderEmail(base)
  assert.match(html, /Review requested: Lesson plan/)
  assert.match(html, /href="https:\/\/app\.example\.com\/documents\/1"/)
  assert.match(html, /School of Maritime Studies/)
  assert.match(text, /Review it: https:\/\/app\.example\.com\/documents\/1/)
  assert.ok(!text.includes("<"), "plain text has no HTML")
})

test("escapes text taken from documents and names", () => {
  const { html } = renderEmail({
    ...base,
    heading: 'Upload: <img src=x onerror="alert(1)">',
    lines: ["A & B <script>alert(1)</script>"],
    greeting: "Hi O'Brien,",
  })
  assert.ok(!html.includes("<script>"))
  assert.ok(!html.includes("<img src=x"))
  assert.match(html, /&lt;script&gt;/)
  assert.match(html, /A &amp; B/)
  assert.match(html, /O&#39;Brien/)
})

test("only http(s) links become buttons", () => {
  const { html } = renderEmail({ ...base, button: { label: "Open", url: "javascript:alert(1)" } })
  assert.ok(!html.includes("javascript:"))
  assert.match(html, /href="#"/)
})

test("greets people by first name, skipping titles", async () => {
  const { firstName } = await import("../../src/lib/names.ts")
  assert.equal(firstName("Capt. Arvind Menon"), "Arvind")
  assert.equal(firstName("Dr. Suresh Pillai"), "Suresh")
  assert.equal(firstName("Priya Sharma"), "Priya")
  assert.equal(firstName("Saswat"), "Saswat")
})
