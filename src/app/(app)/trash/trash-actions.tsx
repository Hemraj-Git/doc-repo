"use client"

import { useState, useTransition } from "react"
import { Loader2, RotateCcw, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import type { TrashKind } from "@/lib/data/trash"
import { purgeTrashItem, restoreTrashItem } from "./actions"

export function TrashActions({ item, canPurge }: { item: { id: string; name: string; kind: TrashKind }; canPurge: boolean }) {
  const [purging, setPurging] = useState(false)
  const [pending, startTransition] = useTransition()

  const restore = () =>
    startTransition(async () => {
      const result = await restoreTrashItem(item.id)
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      toast.success(`“${item.name}” restored`)
    })

  return (
    <div className="flex justify-end gap-1">
      <Button size="sm" variant="outline" onClick={restore} disabled={pending}>
        {pending ? <Loader2 className="animate-spin" /> : <RotateCcw />} Restore
      </Button>
      {canPurge && (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={`Delete “${item.name}” for good`}
          title="Delete for good"
          onClick={() => setPurging(true)}
          disabled={pending}
        >
          <Trash2 />
        </Button>
      )}
      <ConfirmDialog
        open={purging}
        onOpenChange={setPurging}
        title={`Delete “${item.name}” for good?`}
        description={
          item.kind === "folder"
            ? "The folder, everything in it and all their files are removed permanently. This can't be undone."
            : "The files are removed permanently. This can't be undone."
        }
        confirmLabel="Delete for good"
        destructive
        onConfirm={async () => {
          const result = await purgeTrashItem(item.id)
          if (!result.ok) {
            toast.error(result.error)
            return false
          }
          toast.success(`“${item.name}” deleted for good`)
        }}
      />
    </div>
  )
}
