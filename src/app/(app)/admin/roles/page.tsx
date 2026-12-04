import type { Metadata } from "next"
import { PageHeader } from "@/components/page-header"
import { requireNavAccess } from "@/lib/auth/guards"
import { STUDENT_PERMISSIONS } from "@/lib/auth/permissions"
import { listPermissions, listRoles } from "@/lib/data/org"
import { RolesView } from "./roles-view"

export const metadata: Metadata = { title: "Roles & Permissions" }

export default async function RolesPage() {
  const ctx = await requireNavAccess("/admin/roles")
  const [roles, all] = await Promise.all([listRoles(), listPermissions()])
  // A switched-off feature's permissions are hidden here; roles keep them, so switching
  // the feature back on restores everyone's access as it was.
  const permissions = ctx.modules.students ? all : all.filter((p) => !(STUDENT_PERMISSIONS as readonly string[]).includes(p.key))

  return (
    <>
      <PageHeader
        title="Roles & Permissions"
        description="Every user holds Employee. Other roles add permissions on top; a user's access is the union of their roles."
      />
      <RolesView roles={roles} permissions={permissions} myPermissions={ctx.permissions} />
    </>
  )
}
