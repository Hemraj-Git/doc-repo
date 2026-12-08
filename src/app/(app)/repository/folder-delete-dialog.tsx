"use client"

import { useEffect, useState, useTransition } from "react"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { deleteFolder, previewFolderDelete } from "./actions"

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/**
 * Moves a folder and everything in it to the Trash. A reason is needed when it holds files.
 * Folders that can't go (part of a template's layout, or holding recurring requirements) say why up front.
 */
export function FolderDeleteDialog({ folder, onClose }: { folder: { id: string; name: string } | null; onClose: () => void }) {
  const [contents, setContents] = useState<{ id: string; files: number; folders: number; blocked: string | null } | null>(null)
  const [reason, setReason] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  useEffect(() => {
    if (!folder) return
    let cancelled = false
    previewFolderDelete(folder.id).then((r) => {
      if (!cancelled && r.ok) setContents({ id: folder.id, ...r.data })
    })
    return () => {
      cancelled = true
    }
  }, [folder])

  const preview = contents && folder && contents.id === folder.id ? contents : null
  const close = () => {
    setReason("")
    setError(null)
    onClose()
  }

  const confirm = () =>
    startTransition(async () => {
      if (!folder) return
      setError(null)
      if (preview && preview.files > 0 && !reason.trim()) {
        setError("Give a reason")
        return
      }
      const result = await deleteFolder(folder.id, reason)
      if (!result.ok) {
        setError(result.fieldErrors?.reason ?? result.error)
        return
      }
      toast.success(`“${folder.name}” moved to the Trash`)
      close()
    })

  const blocked = preview?.blocked ?? null
  const what = !preview
    ? "It moves to the Trash with everything inside it."
    : preview.files === 0 && preview.folders === 0
      ? "The folder is empty. It moves to the Trash."
      : `It moves to the Trash with ${[
          preview.folders > 0 && plural(preview.folders, "sub-folder", "sub-folders"),
          preview.files > 0 && plural(preview.files, "file", "files"),
        ]
          .filter(Boolean)
          .join(" and ")}.`

  return (
    <Dialog open={Boolean(folder)} onOpenChange={(open) => !open && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{blocked ? `“${folder?.name}” can’t be deleted` : `Delete “${folder?.name}”?`}</DialogTitle>
          <DialogDescription>
            {blocked ??
              `${what} Everything can be restored from the Trash until it is removed for good. Its Reference ID stays reserved until then.`}
          </DialogDescription>
        </DialogHeader>
        {blocked ? (
          <DialogFooter>
            <Button variant="outline" onClick={close}>
              Close
            </Button>
          </DialogFooter>
        ) : (
          <>
            <div className="grid gap-1.5">
              <Label htmlFor="folder-trash-reason">Reason{preview && preview.files > 0 ? "" : " (optional)"}</Label>
              <Textarea
                id="folder-trash-reason"
                rows={3}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Created by mistake"
                aria-invalid={Boolean(error) || undefined}
              />
              {error && <p className="text-xs text-destructive">{error}</p>}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={close} disabled={pending}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={confirm} disabled={pending}>
                {pending && <Loader2 className="animate-spin" />}
                Move to Trash
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
