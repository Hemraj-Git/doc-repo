"use client"

import { useTransition } from "react"
import { useForm, useWatch } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { Loader2, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Field } from "@/components/field"
import { formatHours, trashSettingsSchema, type TrashSettingsInput } from "@/lib/validation/settings"
import { updateTrashSettings } from "./actions"

export function TrashSettingsCard({ initial }: { initial: TrashSettingsInput }) {
  const [pending, startTransition] = useTransition()
  const form = useForm({ resolver: zodResolver(trashSettingsSchema), defaultValues: initial })
  const { errors, isDirty } = form.formState
  const hours = useWatch({ control: form.control, name: "deleteWindowHours" })

  const submit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await updateTrashSettings(values)
      if (!result.ok) {
        Object.entries(result.fieldErrors ?? {}).forEach(([field, message]) =>
          form.setError(field as keyof TrashSettingsInput, { message })
        )
        toast.error(result.error)
        return
      }
      toast.success("Delete & Trash settings saved")
      form.reset(values)
    })
  )

  const windowHint =
    typeof hours === "number" && Number.isFinite(hours)
      ? hours === 0
        ? "Uploaders can't delete their own files; only administrators can."
        : `Uploaders can delete their own file for ${formatHours(hours)} after uploading, until a reviewer acts on it.`
      : "0 turns this off."

  return (
    <form onSubmit={submit} className="max-w-3xl" noValidate>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Trash2 className="size-4" /> Delete &amp; Trash
          </CardTitle>
          <CardDescription>
            Deleted files and folders go to the Trash first and can be restored from there. People with the
            &ldquo;Delete documents&rdquo; permission can delete any document at any time, with a reason.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field id="set-window" label="Uploaders can delete their own file for" error={errors.deleteWindowHours?.message} hint={windowHint}>
            {(d) => (
              <div className="flex items-center gap-2">
                <Input
                  id="set-window"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={720}
                  className="w-28"
                  aria-describedby={d}
                  {...form.register("deleteWindowHours", { valueAsNumber: true })}
                />
                <span className="text-sm text-muted-foreground">hours</span>
              </div>
            )}
          </Field>
          <Field
            id="set-retention"
            label="Keep deleted items in the Trash for"
            error={errors.trashRetentionDays?.message}
            hint="After this, items and their files are removed for good."
          >
            {(d) => (
              <div className="flex items-center gap-2">
                <Input
                  id="set-retention"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={365}
                  className="w-28"
                  aria-describedby={d}
                  {...form.register("trashRetentionDays", { valueAsNumber: true })}
                />
                <span className="text-sm text-muted-foreground">days</span>
              </div>
            )}
          </Field>
          <div className="sm:col-span-2">
            <Button type="submit" disabled={pending || !isDirty}>
              {pending && <Loader2 className="animate-spin" />}
              Save
            </Button>
          </div>
        </CardContent>
      </Card>
    </form>
  )
}
