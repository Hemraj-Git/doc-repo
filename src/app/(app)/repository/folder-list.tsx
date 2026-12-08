"use client"

import { useState } from "react"
import Link from "@/components/intent-link"
import { Folder, FolderTree, LayoutTemplate, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { DocumentCounts, FolderRow } from "@/lib/data/repository"
import { STATUS_STYLES } from "@/lib/documents"
import { formatDate } from "@/lib/format"
import { cn } from "@/lib/utils"
import { FolderDeleteDialog } from "./folder-delete-dialog"
import { FolderDialog, type FolderDialogMode, type FolderParent } from "./folder-dialog"
import { EmptyState } from "@/components/empty-state"

type Props = {
  title: string
  folders: FolderRow[]
  /** Documents in each folder and all its sub-folders (not applicable left out). */
  counts: Map<string, DocumentCounts>
  /** Where new folders are created. */
  parent: FolderParent
  departmentCode: string
  /** New folders here: department rights, or Create access on this folder. */
  canCreate: boolean
  /** Edit folders here: department rights only. */
  canEdit: boolean
  /** Delete (to the Trash) folders here: department rights, or Full access on this folder. */
  canDelete: boolean
  emptyText: string
  /** Link to the "New from template" wizard for this folder, when the user may use it. */
  templateHref?: string
}

const NO_COUNTS: DocumentCounts = { total: 0, uploaded: 0, pending: 0 }

function Count({ value }: { value: number }) {
  return <span className={cn("tabular-nums", value === 0 && "text-muted-foreground")}>{value}</span>
}

export function FolderList({ title, folders, counts, parent, departmentCode, canCreate, canEdit, canDelete, emptyText, templateHref }: Props) {
  const [dialog, setDialog] = useState<FolderDialogMode | null>(null)
  const [deleting, setDeleting] = useState<FolderRow | null>(null)
  const isChildLevel = parent.level === "root"
  const hasActions = canEdit || canDelete

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="section-heading">
          {title} <span className="tabular-nums">({folders.length})</span>
        </h2>
        {canCreate && (
          <div className="flex gap-2">
            {templateHref && (
              <Link href={templateHref} className={buttonVariants({ size: "sm", variant: "outline" })}>
                <LayoutTemplate /> New from template
              </Link>
            )}
            <Button size="sm" onClick={() => setDialog({ kind: "create", parent })}>
              <Plus /> {isChildLevel ? "New folder" : "New sub-folder"}
            </Button>
          </div>
        )}
      </div>

      {folders.length === 0 ? (
        <EmptyState icon={Folder}>
          <p className="text-sm text-muted-foreground">{emptyText}</p>
        </EmptyState>
      ) : (
        <div className="rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Reference ID</TableHead>
                <TableHead>Sub-folders</TableHead>
                <TableHead className="text-right" title="Documents in this folder and all its sub-folders">
                  Total
                </TableHead>
                <TableHead className="text-right" title="A file is uploaded: in review, changes requested or approved">
                  Uploaded
                </TableHead>
                <TableHead className="text-right" title="Waiting for upload">
                  Pending
                </TableHead>
                <TableHead className="hidden md:table-cell">Created</TableHead>
                {hasActions && (
                  <TableHead className="w-10">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {folders.map((f) => (
                <TableRow key={f.id}>
                  <TableCell>
                    <Link
                      href={`/repository/${departmentCode}/${f.id}`}
                      className="flex items-center gap-2 font-medium hover:underline"
                    >
                      {f.allowSubfolders ? (
                        <FolderTree className="size-4 shrink-0 text-primary" />
                      ) : (
                        <Folder className="size-4 shrink-0 text-primary" />
                      )}
                      {f.name}
                    </Link>
                    {f.description && <div className="ml-6 max-w-md truncate text-xs text-muted-foreground">{f.description}</div>}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{f.referenceId ?? <span className="text-muted-foreground">—</span>}</TableCell>
                  <TableCell>
                    {f.allowSubfolders ? (
                      <Badge variant="secondary" className="tabular-nums">
                        {f.subfolderCount}
                      </Badge>
                    ) : (
                      <span className="text-xs text-muted-foreground">Not used</span>
                    )}
                  </TableCell>
                  {(() => {
                    const c = counts.get(f.id) ?? NO_COUNTS
                    return (
                      <>
                        <TableCell className="text-right font-medium">
                          <Count value={c.total} />
                        </TableCell>
                        <TableCell className="text-right">
                          <Count value={c.uploaded} />
                        </TableCell>
                        <TableCell className="text-right">
                          {c.pending > 0 ? (
                            <Badge variant="outline" className={cn("tabular-nums", STATUS_STYLES.pending_upload)}>
                              {c.pending}
                            </Badge>
                          ) : (
                            <Count value={0} />
                          )}
                        </TableCell>
                      </>
                    )
                  })()}
                  <TableCell className="hidden text-xs text-muted-foreground md:table-cell">
                    {formatDate(f.createdAt)}
                    {f.createdBy && <div>{f.createdBy.fullName}</div>}
                  </TableCell>
                  {hasActions && (
                    <TableCell>
                      {/* A template layout's own sub-folders can't be deleted alone (a template update would add them back). */}
                      {(canEdit || (canDelete && !f.templateNodeId)) && (
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={<Button variant="ghost" size="icon-sm" aria-label={`Actions for ${f.name}`} />}
                          >
                            <MoreHorizontal />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {canEdit && (
                              <DropdownMenuItem
                                onClick={() => setDialog({ kind: "edit", folder: f, parentReferenceId: parent.referenceId })}
                              >
                                <Pencil /> Edit
                              </DropdownMenuItem>
                            )}
                            {canEdit && canDelete && !f.templateNodeId && <DropdownMenuSeparator />}
                            {canDelete && !f.templateNodeId && (
                              <DropdownMenuItem variant="destructive" onClick={() => setDeleting(f)}>
                                <Trash2 /> Delete
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <FolderDialog mode={dialog} onClose={() => setDialog(null)} />
      <FolderDeleteDialog folder={deleting} onClose={() => setDeleting(null)} />
    </section>
  )
}
