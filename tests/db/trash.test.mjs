import { before, describe, test } from "node:test"
import assert from "node:assert/strict"
import { asUser, createDb, createDept, createUser, expectErrorInTx, grantSystemRole, one } from "./harness.mjs"

/*
 *   ADMIN: admin (Super Admin)
 *   ACAD:  hod (head) ── staff, staff2
 *   ENG:   engStaff
 *
 *   ACAD root ─┬─ Lesson Plans (ACD-LP) ─── Semester 1
 *              └─ Exams (ACD-EX)
 */
let db
const u = {}
const d = {}
const f = {}
let docType

const sha = (c) => c.repeat(64)
let fileNo = 0

const grant = (tx, folder, user, access) =>
  asUser(tx, u.admin, (t) => t.query("select public.set_folder_permission($1, $2, null, null, $3)", [folder, user, access]))

/** The server's last step of a direct upload. */
async function directUpload(tx, actor, folder, { name = "Direct file", reviewers = [] } = {}) {
  const { id } = await one(tx, "select gen_random_uuid() as id")
  const { department_id } = await one(tx, "select department_id from public.folders where id = $1", [folder])
  fileNo++
  await tx.query(
    `select public.create_direct_document($1, $2, $3, $4, $5, null, null, $6, $7, 'file.pdf', 'pdf', 'application/pdf', 1024, $8)`,
    [actor, id, folder, name, docType, reviewers, `${department_id}/${id}/file-${fileNo}.pdf`, sha("a")]
  )
  return id
}

const requirement = (tx, actor, { folder = f.lessons, uploader = u.staff, reviewers = [] } = {}) =>
  asUser(tx, actor, (t) =>
    one(t, "select public.create_document($1, 'Lesson plan', $2, null, null, $3, $4, $5, null) as id", [
      folder, docType, uploader, reviewers.length > 0, reviewers,
    ])
  ).then((r) => r.id)

function recordVersion(tx, docId, actor) {
  fileNo++
  return one(
    tx,
    `select public.record_document_version($1, $2,
       (select department_id::text from public.documents where id = $2) || '/' || $2 || '/file-' || $3 || '.pdf',
       'v.pdf', 'pdf', 'application/pdf', 1024, $4, null) as id`,
    [actor, docId, fileNo, sha("b")]
  ).then((r) => r.id)
}

const call = (tx, actor, sql, params = []) => asUser(tx, actor, (t) => one(t, sql, params))
const trashDoc = (tx, actor, id, reason = null) =>
  call(tx, actor, "select public.trash_document($1, $2) as id", [id, reason]).then((r) => r.id)
const trashVersion = (tx, actor, id, reason = null) =>
  call(tx, actor, "select public.trash_version($1, $2) as id", [id, reason]).then((r) => r.id)
const trashFolder = (tx, actor, id, reason = null) =>
  call(tx, actor, "select public.trash_folder($1, $2) as id", [id, reason]).then((r) => r.id)
const restore = (tx, actor, item) => call(tx, actor, "select public.restore_trash_item($1)", [item])
const purge = (tx, actor, item) => call(tx, actor, "select public.purge_trash_item($1) as paths", [item]).then((r) => r.paths)

const sees = (tx, viewer, table, id) =>
  asUser(tx, viewer, (t) => t.query(`select id from public.${table} where id = $1`, [id])).then((r) => r.rows.length === 1)
const doc = (tx, id) => one(tx, "select status, current_version_id, trash_item_id from public.documents where id = $1", [id])
const tasks = (tx, viewer) => call(tx, viewer, "select public.my_task_counts() as c").then((r) => r.c)

before(async () => {
  db = await createDb()
  d.admin = await createDept(db, "Administration", "ADMIN")
  d.acad = await createDept(db, "Academics", "ACAD")
  d.eng = await createDept(db, "Engineering", "ENG")

  u.admin = await createUser(db, { name: "Admin", deptId: d.admin })
  await grantSystemRole(db, u.admin, "super_admin")
  u.hod = await createUser(db, { name: "Hod", deptId: d.acad })
  await db.query("update public.departments set head_user_id = $1 where id = $2", [u.hod, d.acad])
  u.staff = await createUser(db, { name: "Staff", deptId: d.acad, reportsTo: u.hod })
  u.staff2 = await createUser(db, { name: "Staff Two", deptId: d.acad, reportsTo: u.hod })
  u.engStaff = await createUser(db, { name: "Eng Staff", deptId: d.eng })

  f.root = (await one(db, "select id from public.folders where department_id = $1 and level = 'root'", [d.acad])).id
  const mk = async (parent, name, ref, level) =>
    (
      await one(
        db,
        `insert into public.folders (parent_id, department_id, level, name, reference_id, allow_subfolders)
         values ($1, $2, $3, $4, $5, true) returning id`,
        [parent, d.acad, level, name, ref]
      )
    ).id
  f.lessons = await mk(f.root, "Lesson Plans", "ACD-LP", "child")
  f.sem1 = await mk(f.lessons, "Semester 1", null, "sub")
  f.exams = await mk(f.root, "Exams", "ACD-EX", "child")

  docType = (await one(db, "select id from public.document_types where code = 'DOC'")).id
})

describe("deleting your own upload", () => {
  test("within the window it goes to the Trash, disappears everywhere, and comes back on restore", async () => {
    await db.transaction(async (tx) => {
      await grant(tx, f.lessons, u.staff, "write")
      const id = await directUpload(tx, u.staff, f.lessons)
      const { current_version_id: v } = await doc(tx, id)

      const item = await trashDoc(tx, u.staff, id)
      for (const viewer of [u.staff, u.hod, u.admin]) {
        assert.equal(await sees(tx, viewer, "documents", id), false)
        assert.equal(await sees(tx, viewer, "document_versions", v), false)
      }
      // The Trash: the deleter, the department's managers and document.delete; not others.
      assert.equal(await sees(tx, u.staff, "trash_items", item), true)
      assert.equal(await sees(tx, u.hod, "trash_items", item), true)
      assert.equal(await sees(tx, u.admin, "trash_items", item), true)
      assert.equal(await sees(tx, u.engStaff, "trash_items", item), false)
      const t = await one(tx, "select kind, name, location, file_count from public.trash_items where id = $1", [item])
      assert.deepEqual(t, { kind: "document", name: "Direct file", location: "Academics / Lesson Plans", file_count: 1 })

      await restore(tx, u.staff, item)
      assert.equal(await sees(tx, u.staff, "documents", id), true)
      assert.equal(await sees(tx, u.staff, "document_versions", v), true)
      assert.equal((await one(tx, "select count(*)::int as n from public.trash_items")).n, 0)
      const audit = await one(tx, "select array_agg(action order by id) as a from public.audit_logs where action in ('trashed', 'restored')")
      assert.deepEqual(audit.a, ["trashed", "restored"])
      await tx.rollback()
    })
  })

  test("after the window, or once a reviewer has acted, only an administrator can delete, with a reason", async () => {
    await db.transaction(async (tx) => {
      await grant(tx, f.lessons, u.staff, "write")
      const late = await directUpload(tx, u.staff, f.lessons, { name: "Late" })
      await tx.query("update public.documents set created_at = now() - interval '25 hours' where id = $1", [late])
      await expectErrorInTx(tx, () => trashDoc(tx, u.staff, late), /within 1 day/)
      await expectErrorInTx(tx, () => trashDoc(tx, u.admin, late), /Give a reason/)
      await trashDoc(tx, u.admin, late, "Uploaded to the wrong folder")

      const reviewed = await directUpload(tx, u.staff, f.lessons, { name: "Reviewed", reviewers: [u.hod] })
      const step = await one(tx, "select id from public.document_review_steps where document_id = $1 and state = 'active'", [reviewed])
      await call(tx, u.hod, "select public.decide_review($1, true, null)", [step.id])
      await expectErrorInTx(tx, () => trashDoc(tx, u.staff, reviewed), /reviewer has already acted/)

      await tx.query("update public.institute_settings set upload_delete_window_hours = 0")
      const fresh = await directUpload(tx, u.staff, f.lessons, { name: "Fresh" })
      await expectErrorInTx(tx, () => trashDoc(tx, u.staff, fresh), /turned off/)
      await tx.rollback()
    })
  })

  test("others can't delete, and the uploader can't delete a requirement itself", async () => {
    await db.transaction(async (tx) => {
      await grant(tx, f.lessons, u.staff, "write")
      const own = await directUpload(tx, u.staff, f.lessons)
      await expectErrorInTx(tx, () => trashDoc(tx, u.staff2, own), /not found/)
      await expectErrorInTx(tx, () => trashDoc(tx, u.engStaff, own), /not found/)
      await expectErrorInTx(tx, () => trashDoc(tx, u.hod, own), /permission to delete/)

      const req = await requirement(tx, u.hod)
      await recordVersion(tx, req, u.staff)
      await expectErrorInTx(tx, () => trashDoc(tx, u.staff, req), /permission to delete/)
      await tx.rollback()
    })
  })
})

describe("deleting the wrong file of a requirement", () => {
  test("during review: back to waiting for upload, the review is set aside, and the next upload carries on", async () => {
    await db.transaction(async (tx) => {
      const req = await requirement(tx, u.hod, { reviewers: [u.hod] })
      const v1 = await recordVersion(tx, req, u.staff)
      assert.equal((await doc(tx, req)).status, "in_review")
      assert.equal((await tasks(tx, u.hod)).to_review, 1)

      const item = await trashVersion(tx, u.staff, v1)
      assert.deepEqual(await doc(tx, req), { status: "pending_upload", current_version_id: null, trash_item_id: null })
      assert.equal((await tasks(tx, u.hod)).to_review, 0)
      assert.equal((await tasks(tx, u.staff)).to_upload, 1)
      assert.equal(await sees(tx, u.staff, "document_versions", v1), false)

      const v2 = await recordVersion(tx, req, u.staff)
      const { version_no } = await one(tx, "select version_no from public.document_versions where id = $1", [v2])
      assert.equal(version_no, 2)
      await expectErrorInTx(tx, () => restore(tx, u.staff, item), /has changed since/)
      await tx.rollback()
    })
  })

  test("goes back to the file before it; restore puts it back; only the latest file can go", async () => {
    await db.transaction(async (tx) => {
      const req = await requirement(tx, u.hod)
      const v1 = await recordVersion(tx, req, u.staff)
      const v2 = await recordVersion(tx, req, u.staff)
      await expectErrorInTx(tx, () => trashVersion(tx, u.staff, v1), /Only the latest/)
      await expectErrorInTx(tx, () => trashVersion(tx, u.staff2, v2), /not found|permission/)

      const item = await trashVersion(tx, u.staff, v2)
      assert.deepEqual(await doc(tx, req), { status: "approved", current_version_id: v1, trash_item_id: null })
      await restore(tx, u.staff, item)
      assert.deepEqual(await doc(tx, req), { status: "approved", current_version_id: v2, trash_item_id: null })
      await tx.rollback()
    })
  })

  test("a rejected earlier file brings back 'changes requested'; a direct upload's only file can't go alone", async () => {
    await db.transaction(async (tx) => {
      const req = await requirement(tx, u.hod, { reviewers: [u.hod] })
      await recordVersion(tx, req, u.staff)
      const step = await one(tx, "select id from public.document_review_steps where document_id = $1 and state = 'active'", [req])
      await call(tx, u.hod, "select public.decide_review($1, false, 'Wrong term')", [step.id])
      const v2 = await recordVersion(tx, req, u.staff)
      await trashVersion(tx, u.staff, v2)
      assert.equal((await doc(tx, req)).status, "changes_requested")

      await grant(tx, f.lessons, u.staff, "write")
      const direct = await directUpload(tx, u.staff, f.lessons)
      const { current_version_id } = await doc(tx, direct)
      await expectErrorInTx(tx, () => trashVersion(tx, u.staff, current_version_id), /Delete the document instead/)
      await tx.rollback()
    })
  })
})

describe("folders", () => {
  test("a folder goes to the Trash with everything inside; files need document.delete", async () => {
    await db.transaction(async (tx) => {
      const inside = await directUpload(tx, u.admin, f.sem1)
      await expectErrorInTx(tx, () => trashFolder(tx, u.hod, f.lessons), /only people who can delete documents/)
      await expectErrorInTx(tx, () => trashFolder(tx, u.admin, f.lessons), /Give a reason/)
      await expectErrorInTx(tx, () => trashFolder(tx, u.staff, f.exams), /permission to delete this folder/)
      await expectErrorInTx(tx, () => trashFolder(tx, u.admin, f.root, "x"), /Department folders/)

      const item = await trashFolder(tx, u.admin, f.lessons, "Old structure")
      const t = await one(tx, "select file_count, folder_count, location from public.trash_items where id = $1", [item])
      assert.deepEqual(t, { file_count: 1, folder_count: 1, location: "Academics" })
      for (const [table, id] of [["folders", f.lessons], ["folders", f.sem1], ["documents", inside]]) {
        assert.equal(await sees(tx, u.hod, table, id), false, `${table} ${id}`)
      }
      // Nothing can be added to it or changed in it meanwhile.
      await expectErrorInTx(
        tx,
        () => asUser(tx, u.admin, (t2) => t2.query("insert into public.folders (parent_id, level, name) values ($1, 'sub', 'New')", [f.lessons])),
        /in the Trash/
      )
      await expectErrorInTx(tx, () => directUpload(tx, u.admin, f.sem1), /permission to upload/)

      await restore(tx, u.hod, item)
      for (const [table, id] of [["folders", f.lessons], ["folders", f.sem1], ["documents", inside]]) {
        assert.equal(await sees(tx, u.hod, table, id), true, `${table} ${id}`)
      }

      // An empty folder only needs folder rights, and no reason.
      await trashFolder(tx, u.hod, f.exams)
      await tx.rollback()
    })
  })

  test("a document deleted before its folder waits for the folder to be restored", async () => {
    await db.transaction(async (tx) => {
      const docId = await directUpload(tx, u.admin, f.sem1)
      const docItem = await trashDoc(tx, u.admin, docId)
      const folderItem = await trashFolder(tx, u.admin, f.lessons)
      await expectErrorInTx(tx, () => restore(tx, u.admin, docItem), /Restore "Lesson Plans" first/)
      await restore(tx, u.admin, folderItem)
      assert.equal(await sees(tx, u.admin, "documents", docId), false)
      await restore(tx, u.admin, docItem)
      assert.equal(await sees(tx, u.admin, "documents", docId), true)
      await tx.rollback()
    })
  })
})

describe("removing for good", () => {
  test("deletes the rows, frees Reference IDs and returns the stored files; items inside go too", async () => {
    await db.transaction(async (tx) => {
      const a = await directUpload(tx, u.admin, f.sem1)
      const req = await requirement(tx, u.hod)
      await recordVersion(tx, req, u.staff)
      await recordVersion(tx, req, u.staff)
      const reqNotice = await one(tx, "select count(*)::int as n from public.notifications where document_id = $1", [req])
      assert.ok(reqNotice.n > 0)
      await trashDoc(tx, u.admin, a)
      const item = await trashFolder(tx, u.admin, f.lessons, "Duplicate")

      await expectErrorInTx(tx, () => purge(tx, u.hod, item), /Only people who can delete documents/)
      const paths = await purge(tx, u.admin, item)
      assert.equal(paths.length, 3)
      assert.ok(paths.every((p) => p.startsWith(`${d.acad}/`)))
      for (const [table, id] of [["folders", f.lessons], ["folders", f.sem1], ["documents", a], ["documents", req]]) {
        assert.equal((await one(tx, `select count(*)::int as n from public.${table} where id = $1`, [id])).n, 0)
      }
      assert.equal((await one(tx, "select count(*)::int as n from public.trash_items")).n, 0)
      assert.equal((await one(tx, "select public.reference_id_available('ACD-LP') as ok")).ok, true)
      assert.equal((await one(tx, "select count(*)::int as n from public.notifications where document_id = $1", [req])).n, 0)
      assert.ok((await one(tx, "select count(*)::int as n from public.audit_logs where action = 'purged'")).n === 1)
      await tx.rollback()
    })
  })

  test("the daily job purges only what is past its time", async () => {
    await db.transaction(async (tx) => {
      const old = await trashDoc(tx, u.admin, await directUpload(tx, u.admin, f.exams, { name: "Old" }), "x")
      await trashDoc(tx, u.admin, await directUpload(tx, u.admin, f.exams, { name: "New" }), "x")
      await tx.query("update public.trash_items set purge_after = now() - interval '1 minute' where id = $1", [old])
      await tx.exec("set local role service_role")
      const { rows } = await tx.query("select item_id, paths, error from public.purge_due_trash()")
      await tx.exec("reset role")
      assert.equal(rows.length, 1)
      assert.equal(rows[0].item_id, old)
      assert.equal(rows[0].error, null)
      assert.equal(rows[0].paths.length, 1)
      assert.equal((await one(tx, "select count(*)::int as n from public.trash_items")).n, 1)
      await tx.rollback()
    })
  })
})

describe("trashed documents stay out of the way", () => {
  test("not counted as tasks, not changeable, not handed over", async () => {
    await db.transaction(async (tx) => {
      const req = await requirement(tx, u.hod)
      assert.equal((await tasks(tx, u.staff)).to_upload, 1)
      await trashDoc(tx, u.admin, req, "Not needed")
      assert.equal((await tasks(tx, u.staff)).to_upload, 0)
      await expectErrorInTx(tx, () => recordVersion(tx, req, u.staff), /in the Trash/)
      await expectErrorInTx(tx, () => call(tx, u.hod, "select public.mark_not_applicable($1, 'x')", [req]), /in the Trash/)

      const moved = await call(tx, u.admin, "select public.hand_over_work($1, $2) as r", [u.staff, u.staff2])
      assert.equal(moved.r.uploads, 0)
      assert.equal((await one(tx, "select assigned_uploader_id from public.documents where id = $1", [req])).assigned_uploader_id, u.staff)
      await tx.rollback()
    })
  })

  test("program and recurring documents are refused", async () => {
    await db.transaction(async (tx) => {
      const req = await requirement(tx, u.hod)
      // A series id is enough for the check; set it directly as the owner.
      await tx.query("alter table public.documents drop constraint if exists documents_series_id_fkey")
      await tx.query("update public.documents set series_id = gen_random_uuid() where id = $1", [req])
      await expectErrorInTx(tx, () => trashDoc(tx, u.admin, req, "x"), /Mark it not applicable instead/)
      await tx.rollback()
    })
  })
})

describe("settings", () => {
  test("the delete window and Trash period stay within range", async () => {
    await db.transaction(async (tx) => {
      await expectErrorInTx(tx, () => tx.query("update public.institute_settings set upload_delete_window_hours = 721"), /institute_settings_delete_window/)
      await expectErrorInTx(tx, () => tx.query("update public.institute_settings set trash_retention_days = 0"), /institute_settings_trash_retention/)
      await tx.query("update public.institute_settings set trash_retention_days = 7")
      const item = await trashDoc(tx, u.admin, await directUpload(tx, u.admin, f.exams), "x")
      const { days } = await one(tx, "select extract(day from purge_after - deleted_at)::int as days from public.trash_items where id = $1", [item])
      assert.equal(days, 7)
      await tx.rollback()
    })
  })

  test("Students & certificates is on by default and reaches the signed-in context", async () => {
    await db.transaction(async (tx) => {
      assert.deepEqual((await call(tx, u.staff, "select public.my_context() -> 'modules' as m")).m, { students: true })
      await tx.query("update public.institute_settings set students_enabled = false")
      assert.deepEqual((await call(tx, u.staff, "select public.my_context() -> 'modules' as m")).m, { students: false })
      assert.equal((await one(tx, "select public.public_institute() ->> 'students_enabled' as s")).s, "false")
      await tx.rollback()
    })
  })
})
