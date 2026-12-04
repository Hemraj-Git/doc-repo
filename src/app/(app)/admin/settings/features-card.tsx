"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { GraduationCap, ToggleRight } from "lucide-react"
import { toast } from "sonner"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Switch } from "@/components/ui/switch"
import { setStudentsEnabled } from "./actions"

export function FeaturesCard({ studentsEnabled }: { studentsEnabled: boolean }) {
  const router = useRouter()
  const [confirming, setConfirming] = useState<boolean | null>(null)

  const apply = async (enabled: boolean) => {
    const result = await setStudentsEnabled(enabled)
    if (!result.ok) {
      toast.error(result.error)
      return false
    }
    toast.success(enabled ? "Students & certificates switched on" : "Students & certificates switched off")
    router.refresh()
  }

  return (
    <Card className="max-w-3xl">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ToggleRight className="size-4" /> Features
        </CardTitle>
        <CardDescription>Switch off what this organisation doesn&apos;t use. Nothing is deleted.</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex items-start justify-between gap-4 rounded-lg border p-4">
          <div className="flex gap-3">
            <GraduationCap className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
            <div className="space-y-1">
              <label htmlFor="feature-students" className="text-sm font-medium">
                Students &amp; certificates
              </label>
              <p className="text-sm text-muted-foreground">
                Student records, certificates, certificate types, the verification log and the public certificate
                verification page.
              </p>
            </div>
          </div>
          <Switch id="feature-students" checked={studentsEnabled} onCheckedChange={(v) => setConfirming(v)} />
        </div>
      </CardContent>

      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(open) => !open && setConfirming(null)}
        title={confirming ? "Switch on Students & certificates?" : "Switch off Students & certificates?"}
        description={
          confirming
            ? "Students, certificates and the public verification page come back, with all their records, for everyone whose role allows them."
            : "Students, Certificate Types and the Verification Log disappear from the menu, and the public verification page and QR links stop working. All records are kept and come back when you switch this on again."
        }
        confirmLabel={confirming ? "Switch on" : "Switch off"}
        destructive={confirming === false}
        onConfirm={() => apply(confirming === true)}
      />
    </Card>
  )
}
