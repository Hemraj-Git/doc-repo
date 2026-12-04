"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { ChevronDown, FileX, Loader2, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { formatDateTime } from "@/lib/format"
import { deleteDocument, deleteVersion } from "../actions"

export type DeleteOption = {
  /** A reason is required unless you are deleting your own upload. */
  reasonRequired: boolean
  /** Uploaders deleting their own upload: until when they may. */
  until: string | null
}

type Props = {
  documentId: string
  documentName: string
  retentionDays: number
  /** Delete the whole document. */
  document: DeleteOption | null
  /** Delete only the latest file. */
  file: (DeleteOption & { versionId: string; versionNo: number; fileName: string; revertsTo: string }) | null
}

/** "Delete" on a document page: the whole document, or only its latest file. Both go to the Trash. */
export function DeleteControls({ documentId, documentName, retentionDays, document, file }: Props) {
  const router = useRouter()
  const [target, setTarget] = useState<"document" | "file" | null>(null)
  const [reason, setReason] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  if (!document && !file) return null

  const option = target === "document" ? document : target === "file" ? file : null
  const open = (t: "document" | "file") => {
    setTarget(t)
    setReason("")
    setError(null)
  }

  const confirm = () =>
    startTransition(async () => {
      setError(null)
      if (option?.reasonRequired && !reason.trim()) {
        setError("Give a reason")
        return
      }
      if (target === "document") {
        const result = await deleteDocument(documentId, reason)
        if (!result.ok) {
          setError(result.fieldErrors?.reason ?? result.error)
          return
        }
        toast.success(`"${documentName}" moved to the Trash`)
        router.push(result.data.href)
      } else if (file) {
        const result = await deleteVersion(documentId, file.versionId, reason)
        if (!result.ok) {
          setError(result.fieldErrors?.reason ?? result.error)
          return
        }
        toast.success(`Version ${file.versionNo} moved to the Trash`)
        setTarget(null)
        router.refresh()
      }
    })

  return (
    <>
      {document && file ? (
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" />}>
            <Trash2 /> Delete <ChevronDown className="size-3.5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => open("file")}>
              <FileX /> Delete version {file.versionNo} only
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={() => open("document")}>
              <Trash2 /> Delete the document
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : file ? (
        <Button variant="outline" onClick={() => open("file")}>
          <FileX /> Delete file
        </Button>
      ) : (
        <Button variant="outline" onClick={() => open("document")}>
          <Trash2 /> Delete
        </Button>
      )}

      <Dialog open={target !== null} onOpenChange={(o) => !o && setTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{target === "file" && file ? `Delete version ${file.versionNo}?` : "Delete this document?"}</DialogTitle>
            <DialogDescription>
              {target === "file" && file ? (
                <>
                  <span className="font-medium text-foreground">{file.fileName}</span> moves to the Trash. {file.revertsTo}
                </>
              ) : (
                <>
                  <span className="font-medium text-foreground">{documentName}</span> and all its files move to the Trash.
                </>
              )}{" "}
              It can be restored from the Trash for {retentionDays} {retentionDays === 1 ? "day" : "days"}.
            </DialogDescription>
          </DialogHeader>
          {option?.until && (
            <p className="rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              You can delete your own upload until {formatDateTime(option.until)}, while no reviewer has acted on it.
            </p>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="trash-reason">Reason{option?.reasonRequired ? "" : " (optional)"}</Label>
            <Textarea
              id="trash-reason"
              rows={3}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Uploaded the wrong file"
              aria-invalid={Boolean(error) || undefined}
            />
            {error && <p className="text-xs text-destructive">{error}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTarget(null)} disabled={pending}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={confirm} disabled={pending}>
              {pending && <Loader2 className="animate-spin" />}
              Move to Trash
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
