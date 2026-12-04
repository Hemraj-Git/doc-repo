import type { Metadata } from "next"
import { PageHeader } from "@/components/page-header"
import { requireNavAccess } from "@/lib/auth/guards"
import { brandingUrl, getInstituteSettings } from "@/lib/data/settings"
import { FeaturesCard } from "./features-card"
import { LogoCard } from "./logo-card"
import { SettingsForm } from "./settings-form"
import { TrashSettingsCard } from "./trash-settings-card"

export const metadata: Metadata = { title: "Institute Settings" }

export default async function SettingsPage() {
  await requireNavAccess("/admin/settings")
  const s = await getInstituteSettings()

  return (
    <>
      <PageHeader
        title="Institute Settings"
        description="Institute details for the verification portal and slips, and the academic year used for recurring requirements."
      />
      <SettingsForm
        canEdit
        initial={{
          instituteName: s.instituteName,
          address: s.address ?? "",
          contactEmail: s.contactEmail ?? "",
          academicYearStartMonth: s.academicYearStartMonth,
        }}
      />
      <div className="mt-6 space-y-6">
        <LogoCard kind="full" logoUrl={brandingUrl(s.logoPath)} canEdit />
        <LogoCard kind="short" logoUrl={brandingUrl(s.logoShortPath)} canEdit />
        <TrashSettingsCard
          initial={{ deleteWindowHours: s.uploadDeleteWindowHours, trashRetentionDays: s.trashRetentionDays }}
        />
        <FeaturesCard studentsEnabled={s.studentsEnabled} />
      </div>
    </>
  )
}
