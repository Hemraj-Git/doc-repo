import type { Metadata } from "next"
import Link from "@/components/intent-link"
import { ArrowLeft } from "lucide-react"
import { PageHeader } from "@/components/page-header"
import { requireNavAccess } from "@/lib/auth/guards"
import { hasPerm } from "@/lib/auth/permissions"
import { ShowMore, filterParams, shownRows } from "@/components/show-more"
import { listAssignments, listDesignations, listKpis } from "@/lib/data/kpis"
import { listDepartments } from "@/lib/data/org"
import { todayIso } from "@/lib/format"
import { AssignmentsTable } from "./assignments-table"
import { AssignmentsToolbar } from "./assignments-toolbar"
import { parseAssignmentFilters } from "./filters"

export const metadata: Metadata = { title: "KPI assignments" }

export default async function AssignmentsPage({ searchParams }: PageProps<"/kpis/assignments">) {
  const ctx = await requireNavAccess("/kpis")
  const params = await searchParams
  const filters = parseAssignmentFilters((k) => (typeof params[k] === "string" ? (params[k] as string) : undefined))
  const shown = shownRows(params.show)
  const [fetched, kpis, departments, designationsInUse] = await Promise.all([
    listAssignments(filters, shown + 1),
    listKpis(),
    listDepartments(),
    listDesignations(),
  ])
  const rows = fetched.slice(0, shown)
  // From everyone's profiles, not just the rows on this page; keep a chosen one listed even if no one has it now.
  const designations = [...new Set([...designationsInUse.map((d) => d.designation), ...(filters.designation ? [filters.designation] : [])])].sort()

  return (
    <>
      <Link href="/kpis" className="mb-2 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> KPIs
      </Link>
      <PageHeader
        title="KPI assignments"
        description="Who has which KPI, for which year, and how they are scoring. The Projected Score uses the periods scored so far; the Final Score is generated once the year is over and every period is decided."
      />
      <AssignmentsToolbar
        kpis={kpis.map((k) => ({ value: k.id, label: k.name }))}
        departments={departments.filter((d) => d.isActive).map((d) => ({ value: d.id, label: d.name }))}
        designations={designations}
      />
      <AssignmentsTable
        rows={rows}
        canManage={hasPerm(ctx, "kpi.assign.own_dept", "kpi.assign.any_dept", "kpi.manage")}
        today={todayIso()}
      />
      {fetched.length > shown && (
        <div className="mt-4">
          <ShowMore shown={shown} params={filterParams(params)} limitNote="Use the search or filters to narrow the list." />
        </div>
      )}
    </>
  )
}
