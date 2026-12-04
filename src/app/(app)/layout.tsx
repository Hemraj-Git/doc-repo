import { cookies } from "next/headers"
import { redirect } from "next/navigation"
import { after } from "next/server"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { AppHeader } from "@/components/shell/app-header"
import { AppSidebar } from "@/components/shell/app-sidebar"
import { requireAppContext } from "@/lib/auth/session"
import { getTaskCounts, listNotifications } from "@/lib/data/documents"
import { brandingUrl, getInstituteSettings } from "@/lib/data/settings"
import { sendQueuedEmails } from "@/lib/email/outbox"
import { siteUrl } from "@/lib/verification/site"
import packageJson from "../../../package.json"

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireAppContext()
  if (ctx.user.mustChangePassword) redirect("/change-password")

  const [cookieStore, counts, notifications, settings, origin] = await Promise.all([
    cookies(),
    getTaskCounts(),
    listNotifications(),
    getInstituteSettings(),
    siteUrl(),
  ])
  // Send any queued notification emails once this page has been sent.
  after(() => sendQueuedEmails(origin))
  const sidebarOpen = cookieStore.get("sidebar_state")?.value !== "false"
  const institute = {
    name: settings.instituteName,
    logoUrl: brandingUrl(settings.logoPath),
    shortLogoUrl: brandingUrl(settings.logoShortPath),
  }
  const access = { permissions: ctx.permissions, isHod: ctx.isHod, hasSubordinates: ctx.hasSubordinates, modules: ctx.modules }

  return (
    <SidebarProvider defaultOpen={sidebarOpen}>
      <a
        href="#main"
        className="sr-only z-50 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to main content
      </a>
      <AppSidebar
        institute={institute}
        version={packageJson.version}
        access={access}
        badges={{ tasks: counts.toUpload + counts.toReview + counts.kpiToFill + counts.kpiToReview + counts.kpiToScore }}
      />
      <SidebarInset>
        <AppHeader
          user={ctx.user}
          department={ctx.department}
          roles={ctx.roles.map((r) => r.name)}
          notifications={notifications}
          unreadNotifications={counts.unreadNotifications}
        />
        <div id="main" tabIndex={-1} className="mx-auto w-full max-w-[1440px] flex-1 p-4 outline-none md:p-6">
          {children}
        </div>
      </SidebarInset>
    </SidebarProvider>
  )
}
