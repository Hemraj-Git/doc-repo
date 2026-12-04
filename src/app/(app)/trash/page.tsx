import type { Metadata } from "next"
import { FileText, FileX, Folder, Trash2 } from "lucide-react"
import { EmptyState } from "@/components/empty-state"
import { PageHeader } from "@/components/page-header"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { requireNavAccess } from "@/lib/auth/guards"
import { hasPerm } from "@/lib/auth/permissions"
import { getInstituteSettings } from "@/lib/data/settings"
import { listTrash, type TrashKind, type TrashRow } from "@/lib/data/trash"
import { formatDate, formatDateTime } from "@/lib/format"
import { TrashActions } from "./trash-actions"

export const metadata: Metadata = { title: "Trash" }

const KIND_ICONS: Record<TrashKind, typeof FileText> = { document: FileText, version: FileX, folder: Folder }

function contents(t: TrashRow) {
  if (t.kind !== "folder") return t.kind === "version" ? "One file" : t.fileCount === 1 ? "1 file" : `${t.fileCount} files`
  const parts = [
    t.folderCount > 0 && `${t.folderCount} sub-folder${t.folderCount === 1 ? "" : "s"}`,
    t.fileCount > 0 && `${t.fileCount} file${t.fileCount === 1 ? "" : "s"}`,
  ].filter(Boolean)
  return parts.length ? `Folder with ${parts.join(" and ")}` : "Empty folder"
}

export default async function TrashPage() {
  const ctx = await requireNavAccess("/trash")
  const [items, settings] = await Promise.all([listTrash(), getInstituteSettings()])
  const canPurge = hasPerm(ctx, "document.delete")
  const days = settings.trashRetentionDays

  return (
    <div className="space-y-6">
      <PageHeader
        title="Trash"
        description={`Deleted documents, files and folders stay here for ${days} ${days === 1 ? "day" : "days"}, then they are removed for good. Restore puts an item back where it was.`}
      />

      {items.length === 0 ? (
        <EmptyState icon={Trash2}>
          <p className="text-sm text-muted-foreground">The Trash is empty.</p>
        </EmptyState>
      ) : (
        <div className="rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Item</TableHead>
                <TableHead>Deleted</TableHead>
                <TableHead>Reason</TableHead>
                <TableHead>Removed for good</TableHead>
                <TableHead className="w-0">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((t) => {
                const Icon = KIND_ICONS[t.kind]
                return (
                  <TableRow key={t.id}>
                    <TableCell>
                      <div className="flex items-start gap-2">
                        <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                        <div className="min-w-0">
                          <div className="max-w-xs truncate font-medium">{t.name}</div>
                          <div className="max-w-xs truncate text-xs text-muted-foreground">
                            {contents(t)} · {t.location ?? t.departmentName}
                          </div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatDateTime(t.deletedAt)}
                      <div>{t.deletedBy?.id === ctx.user.id ? "by you" : t.deletedBy ? `by ${t.deletedBy.fullName}` : ""}</div>
                    </TableCell>
                    <TableCell className="max-w-xs text-sm whitespace-pre-wrap">
                      {t.reason ?? <span className="text-muted-foreground">—</span>}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">{formatDate(t.purgeAfter)}</TableCell>
                    <TableCell>
                      <TrashActions item={{ id: t.id, name: t.name, kind: t.kind }} canPurge={canPurge} />
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  )
}
