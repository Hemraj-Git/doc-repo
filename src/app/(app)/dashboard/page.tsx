import type { Metadata } from "next"
import { cache, Suspense } from "react"
import { PageHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import type { AccessContext } from "@/lib/auth/permissions"
import { requireAppContext, type AppContext } from "@/lib/auth/session"
import { APP_TIMEZONE } from "@/lib/config"
import { widgetsFor, type WidgetDef } from "@/lib/dashboard/widgets"
import {
  getTaskCounts,
  listDocumentsByIds,
  listRecentlyApproved,
  listRequirements,
  listReviewTasks,
  listTeamDocuments,
  listUploadTasks,
} from "@/lib/data/documents"
import { daysSince, isClosed } from "@/lib/documents"
import { formatDate, todayIso } from "@/lib/format"
import { firstName } from "@/lib/names"
import { ActivityChart } from "@/components/charts/activity-chart"
import { BarList } from "@/components/charts/bar-list"
import {
  activitySeries,
  auditFeed,
  countsByDepartment,
  countsByType,
  departmentCompliance,
  departmentSummary,
  recentDocumentIds,
} from "@/lib/data/insights"
import { listSchedulerRuns, schedulerIsStale } from "@/lib/data/scheduler"
import { verificationsThisMonth } from "@/lib/data/students"
import { listAssignments, listMyAssignments, myKpiEntryCounts } from "@/lib/data/kpis"
import { NoticeToast } from "./notice-toast"
import { AuditFeed } from "./widgets/audit-feed"
import { OrgStats } from "./widgets/org-stats"
import { QuickActions } from "./widgets/quick-actions"
import { RecurringCompliance, SchedulerHealth } from "./widgets/recurring-widgets"
import { KpiCompliance, KpisToScore, MyKpiEvidence } from "./widgets/kpi-widgets"
import { SetupHealth } from "./widgets/setup-health"
import { WidgetCard } from "./widgets/widget-card"
import { DocList, MyKpis, RequirementTracker, ReviewList, StatusBreakdown, TeamWorkload, Tiles } from "./widgets/work-widgets"

export const metadata: Metadata = { title: "Dashboard" }

function greeting() {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: APP_TIMEZONE }).format(new Date())
  )
  if (hour < 12) return "Good morning"
  if (hour < 17) return "Good afternoon"
  return "Good evening"
}

// -----------------------------------------------------------------------------
// Data. Each source is loaded at most once per page view (React cache), and each
// widget streams in as soon as its own data is ready.
//
// "My work" loads first: everything else waits until it has finished, so the
// person's own tasks are not queued behind the institute-wide charts.
// -----------------------------------------------------------------------------
const load = {
  counts: cache(() => getTaskCounts()),
  uploads: cache((ctx: AppContext) => listUploadTasks(ctx)),
  reviews: cache((ctx: AppContext) => listReviewTasks(ctx)),
  recentlyAccessed: cache(async () => listDocumentsByIds(await recentDocumentIds())),
  myKpi: cache(async (userId: string) => {
    const today = todayIso()
    const weekAhead = new Date(`${today}T00:00:00Z`)
    weekAhead.setUTCDate(weekAhead.getUTCDate() + 7)
    const [mine, counts] = await Promise.all([listMyAssignments(userId), myKpiEntryCounts(userId, today, weekAhead.toISOString().slice(0, 10))])
    return { assignments: mine.filter((a) => a.status === "active").length, ...counts }
  }),

  requirements: cache((ctx: AppContext) => listRequirements(ctx, { state: "open" }).then((p) => p.rows)),
  team: cache((ctx: AppContext) => listTeamDocuments(ctx).then((p) => p.rows)),
  byDepartment: cache(() => countsByDepartment()),
  byType: cache((departmentId?: string) => countsByType(departmentId)),
  activity: cache(() => activitySeries(30)),
  recentlyApproved: cache(() => listRecentlyApproved()),
  audit: cache((departmentId?: string) => auditFeed(departmentId ? { departmentId } : undefined)),
  deptSummary: cache((departmentId: string) => departmentSummary(departmentId)),
  compliance: cache((departmentId: string) => departmentCompliance(departmentId)),
  schedulerRuns: cache(() => listSchedulerRuns(5)),
  verifications: cache(() => verificationsThisMonth(`${todayIso().slice(0, 8)}01`)),
  kpiByDepartment: cache(async () => {
    const rows = await listAssignments({ status: "active" })
    const by = new Map<string, { department: string; assignments: number; overdue: number }>()
    for (const r of rows) {
      const x = by.get(r.department.id) ?? { department: r.department.name, assignments: 0, overdue: 0 }
      x.assignments++
      x.overdue += r.summary.overdue
      by.set(r.department.id, x)
    }
    return [...by.values()].sort((a, b) => b.overdue - a.overdue || a.department.localeCompare(b.department))
  }),
}

/** Resolves once the "My work" data has loaded (or failed — the widgets show their own errors). */
const myWorkLoaded = cache(async (ctx: AppContext) => {
  await Promise.allSettled([load.counts(), load.uploads(ctx), load.reviews(ctx), load.recentlyAccessed(), load.myKpi(ctx.user.id)])
})

// -----------------------------------------------------------------------------
// Widgets
// -----------------------------------------------------------------------------

/** Widgets that only appear when they have something to show: no placeholder while loading. */
const CONDITIONAL = new Set(["my-kpi-evidence", "kpis-to-score"])

async function Widget({ widget, access, ctx }: { widget: WidgetDef; access: AccessContext; ctx: AppContext }) {
  if (widget.section !== "work") await myWorkLoaded(ctx)
  const content = await widgetContent(widget, access, ctx)
  if (content === undefined) return null
  return <WidgetCard widget={widget}>{content}</WidgetCard>
}

/** The widget's body; `undefined` hides the whole card. */
async function widgetContent(widget: WidgetDef, access: AccessContext, ctx: AppContext): Promise<React.ReactNode> {
  switch (widget.id) {
    // Work
    case "my-kpis":
      return <MyKpis counts={await load.counts()} />
    case "kpis-to-score": {
      const counts = await load.counts()
      return counts.kpiToReview + counts.kpiToScore > 0 ? <KpisToScore toReview={counts.kpiToReview} toScore={counts.kpiToScore} /> : undefined
    }
    case "my-kpi-evidence": {
      const myKpi = await load.myKpi(ctx.user.id)
      return myKpi.assignments > 0 ? <MyKpiEvidence data={myKpi} /> : undefined
    }
    case "to-upload":
      return (
        <DocList
          documents={(await load.uploads(ctx)).filter((d) => d.status === "pending_upload")}
          empty="No uploads are waiting for you."
          moreHref="/tasks"
          meta={(d) => `${d.department.code} · ${d.dueDate ? `due ${formatDate(d.dueDate)}` : `${daysSince(d.createdAt)}d pending`}`}
        />
      )
    case "to-review":
      return <ReviewList tasks={await load.reviews(ctx)} />
    case "changes-requested":
      return (
        <DocList
          documents={(await load.uploads(ctx)).filter((d) => d.status === "changes_requested")}
          empty="Nothing has been sent back to you."
          moreHref="/tasks"
          meta={(d) => `${d.department.code} · v${d.currentVersion?.versionNo ?? 0}`}
        />
      )
    case "recently-accessed":
      return (
        <DocList
          documents={await load.recentlyAccessed()}
          empty="Documents you view or download appear here."
          moreHref="/my-documents"
          meta={(d) => `${d.department.code} · ${d.folder.level === "root" ? "Standalone" : d.folder.name}`}
        />
      )

    // Institute overview
    case "org-stats":
      return <OrgStats />
    case "setup-health":
      return <SetupHealth />
    case "quick-actions":
      return <QuickActions access={access} />
    case "scheduler-health": {
      const runs = await load.schedulerRuns()
      return <SchedulerHealth run={runs[0] ?? null} stale={schedulerIsStale(runs)} />
    }
    case "verification-stats": {
      const v = await load.verifications()
      return (
        <Tiles
          tiles={[
            { label: "Requests", value: v.total, href: "/admin/verifications" },
            { label: "Matched", value: v.matched, href: "/admin/verifications?outcome=matched" },
          ]}
        />
      )
    }
    case "kpi-compliance":
      return <KpiCompliance rows={await load.kpiByDepartment()} />
    case "docs-by-department":
      return <BarList data={await load.byDepartment()} empty="No documents yet." />
    case "docs-by-type":
      return <BarList data={await load.byType()} empty="No documents yet." />
    case "activity-trend":
      return <ActivityChart data={await load.activity()} />
    case "recently-approved":
      return (
        <DocList
          documents={await load.recentlyApproved()}
          empty="Nothing approved yet."
          moreHref="/search?status=approved"
          meta={(d) => `${d.department.code} · v${d.currentVersion?.versionNo ?? 0} · ${formatDate(d.updatedAt)}`}
        />
      )
    case "recent-audit":
      return <AuditFeed {...await load.audit()} moreHref="/audit" />

    // My department
    case "dept-kpis": {
      const s = await load.deptSummary(ctx.department.id)
      return (
        <Tiles
          tiles={[
            { label: "Documents", value: s.total, href: "/team" },
            { label: "Pending uploads", value: s.pendingUpload + s.changesRequested, href: "/requirements", tone: "attention" },
            { label: "In review", value: s.inReview, href: "/requirements" },
            { label: "Approved this month", value: s.approvedThisMonth },
          ]}
        />
      )
    }
    case "recurring-compliance":
      return <RecurringCompliance data={await load.compliance(ctx.department.id)} />
    case "requirement-tracker":
      return <RequirementTracker documents={await load.requirements(ctx)} />
    case "dept-docs-by-type":
      return <BarList data={await load.byType(ctx.department.id)} empty="No documents in your department yet." />
    case "dept-activity":
      return <AuditFeed {...await load.audit(ctx.department.id)} moreHref="/audit" />

    // My team
    case "team-workload":
      return <TeamWorkload documents={await load.team(ctx)} />
    case "team-pending":
      return (
        <DocList
          documents={(await load.team(ctx)).filter((d) => !isClosed(d.status)).sort((a, b) => a.createdAt.localeCompare(b.createdAt))}
          empty="Nothing pending in your team."
          moreHref="/team"
          meta={(d) => `${d.uploader.fullName} · ${daysSince(d.createdAt)}d`}
        />
      )
    case "team-recent":
      return (
        <DocList
          documents={(await load.team(ctx))
            .filter((d) => d.currentVersion)
            .sort((a, b) => b.currentVersion!.uploadedAt.localeCompare(a.currentVersion!.uploadedAt))}
          empty="No uploads by your team yet."
          moreHref="/team"
          meta={(d) => `v${d.currentVersion!.versionNo} by ${d.uploader.fullName} · ${formatDate(d.currentVersion!.uploadedAt)}`}
        />
      )
    case "team-status":
      return <StatusBreakdown documents={await load.team(ctx)} />

    default:
      return null
  }
}

function WidgetPlaceholder({ widget }: { widget: WidgetDef }) {
  if (CONDITIONAL.has(widget.id)) return null
  return (
    <WidgetCard widget={widget}>
      <Skeleton className="h-24" />
    </WidgetCard>
  )
}

export default async function DashboardPage({ searchParams }: PageProps<"/dashboard">) {
  const ctx = await requireAppContext()
  const { notice } = await searchParams
  const access: AccessContext = { permissions: ctx.permissions, isHod: ctx.isHod, hasSubordinates: ctx.hasSubordinates, modules: ctx.modules }

  return (
    <div className="space-y-8">
      <NoticeToast notice={typeof notice === "string" ? notice : undefined} />

      <PageHeader
        title={`${greeting()}, ${firstName(ctx.user.fullName)}`}
        description={[ctx.user.designation, ctx.department.name].filter(Boolean).join(" · ")}
        actions={ctx.roles.map((r) => (
          <Badge key={r.id} variant={r.systemKey === "employee" ? "outline" : "secondary"}>
            {r.name}
          </Badge>
        ))}
      />

      {widgetsFor(access).map((s) => (
        <section key={s.section} aria-labelledby={`section-${s.section}`} className="space-y-3">
          <h2 id={`section-${s.section}`} className="section-heading">
            {s.title}
          </h2>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {s.widgets.map((w) => (
              <Suspense key={w.id} fallback={<WidgetPlaceholder widget={w} />}>
                <Widget widget={w} access={access} ctx={ctx} />
              </Suspense>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
