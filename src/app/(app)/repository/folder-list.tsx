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
import type { FolderRow } from "@/lib/data/repository"
import { formatDate } from "@/lib/format"
import { FolderDeleteDialog } from "./folder-delete-dialog"
import { FolderDialog, type FolderDialogMode, type FolderParent } from "./folder-dialog"
import { EmptyState } from "@/components/empty-state"

type Props = {
  title: string
  folders: FolderRow[]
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

export function FolderList({ title, folders, parent, departmentCode, canCreate, canEdit, canDelete, emptyText, templateHref }: Props) {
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
                <TableHead>Created</TableHead>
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
                  <TableCell className="text-xs text-muted-foreground">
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
