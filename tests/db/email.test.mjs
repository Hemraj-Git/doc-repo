import { before, describe, test } from "node:test"
import assert from "node:assert/strict"
import { asUser, createDb, createDept, createUser, expectError, one } from "./harness.mjs"

let db
const u = {}

const notify = (userId, type, title = "Title") =>
  one(
    db,
    `insert into public.notifications (user_id, type, title, body, link) values ($1, $2, $3, 'Body', '/tasks') returning id, email_state`,
    [userId, type, title]
  )
const stateOf = (id) => one(db, "select email_state, email_attempts, email_error from public.notifications where id = $1", [id])
const claim = (limit = 25) => db.query("select * from public.claim_notification_emails($1)", [limit]).then((r) => r.rows)
const finish = (id, ok, error = null) => db.query("select public.finish_notification_email($1, $2, $3)", [id, ok, error])
const drain = async () => {
  for (const row of await claim(100)) await finish(row.id, true)
}

before(async () => {
  db = await createDb()
  const dept = await createDept(db, "Academics", "ACAD")
  u.a = await createUser(db, { name: "Asha", deptId: dept })
  u.b = await createUser(db, { name: "Bala", deptId: dept })
})

describe("email outbox", () => {
  test("assignments, review requests and send-backs are queued; other types are not", async () => {
    for (const type of ["upload_requested", "review_requested", "changes_requested", "kpi_to_fill", "kpi_to_review", "kpi_to_score"]) {
      assert.equal((await notify(u.a, type)).email_state, "pending", type)
    }
    for (const type of ["document_approved", "kpi_reviewed", "folder_shared", "kpi_scores_released"]) {
      assert.equal((await notify(u.a, type)).email_state, null, type)
    }
    await drain()
  })

  test("claiming returns the recipient and marks rows as sending, once", async () => {
    const n = await notify(u.a, "review_requested", "Review: Lesson plan")
    const rows = await claim()
    assert.equal(rows.length, 1)
    assert.equal(rows[0].id, n.id)
    assert.match(rows[0].email, /@/)
    assert.equal(rows[0].full_name, "Asha")
    assert.equal(rows[0].title, "Review: Lesson plan")
    assert.equal((await stateOf(n.id)).email_state, "sending")
    assert.equal((await claim()).length, 0, "a claimed row is not handed out twice")

    await finish(n.id, true)
    assert.equal((await stateOf(n.id)).email_state, "sent")
  })

  test("failures are retried, then given up after 5 attempts", async () => {
    const n = await notify(u.b, "kpi_to_fill")
    for (let attempt = 1; attempt <= 5; attempt++) {
      const rows = await claim()
      assert.equal(rows.length, 1, `attempt ${attempt}`)
      await finish(n.id, false, "SMTP timeout")
    }
    const s = await stateOf(n.id)
    assert.equal(s.email_state, "failed")
    assert.equal(s.email_attempts, 5)
    assert.equal(s.email_error, "SMTP timeout")
    assert.equal((await claim()).length, 0)
  })

  test("deactivated people and day-old notifications are skipped", async () => {
    const old = await notify(u.a, "upload_requested")
    await db.query("update public.notifications set created_at = now() - interval '2 days' where id = $1", [old.id])
    await db.query("update public.profiles set is_active = false where id = $1", [u.b])
    const inactive = await notify(u.b, "upload_requested")

    assert.equal((await claim()).length, 0)
    assert.equal((await stateOf(old.id)).email_state, "skipped")
    assert.equal((await stateOf(inactive.id)).email_state, "skipped")
    await db.query("update public.profiles set is_active = true where id = $1", [u.b])
  })

  test("a sender that stopped mid-way is retried after 10 minutes", async () => {
    const n = await notify(u.a, "kpi_to_score")
    await claim()
    await db.query("update public.notifications set emailed_at = now() - interval '11 minutes' where id = $1", [n.id])
    const rows = await claim()
    assert.deepEqual(rows.map((r) => r.id), [n.id])
    await finish(n.id, true)
  })

  test("only the server role can claim or finish emails", async () => {
    await expectError(asUser(db, u.a, (t) => t.query("select * from public.claim_notification_emails(10)")), /permission denied/)
    await expectError(
      asUser(db, u.a, (t) => t.query("select public.finish_notification_email(gen_random_uuid(), true, null)")),
      /permission denied/
    )
  })
})

describe("password reset requests", () => {
  test("signed-in users cannot read or write the table", async () => {
    await expectError(asUser(db, u.a, (t) => t.query("select * from public.password_reset_requests")), /permission denied/)
    await expectError(
      asUser(db, u.a, (t) => t.query("insert into public.password_reset_requests (email_hash, ip_hash) values ('x', 'y')")),
      /permission denied/
    )
  })
})
