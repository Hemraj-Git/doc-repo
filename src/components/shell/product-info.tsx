"use client"

import { useState } from "react"
import Image from "next/image"
import { Info, Mail } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar"
import { PRODUCT_FULL_NAME, PRODUCT_NAME, SUPPORT_EMAIL } from "@/lib/product"


/** Product logo for the sidebar footer, with an "i" button that opens the product details. */
export function ProductInfo({ version, licensedTo }: { version: string; licensedTo: string }) {
  const [open, setOpen] = useState(false)

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {/* Expanded sidebar: full logo + info button */}
      <div className="flex items-center justify-between gap-2 border-t px-2 pt-3 pb-1 group-data-[collapsible=icon]:hidden">
        <Image
          src="/brand/cgmatrix.svg"
          alt={`${PRODUCT_NAME} – ${PRODUCT_FULL_NAME}`}
          width={750}
          height={142}
          unoptimized
          className="h-6 w-auto"
        />
        <Button
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground hover:text-foreground"
          aria-label={`About ${PRODUCT_NAME}`}
          onClick={() => setOpen(true)}
        >
          <Info />
        </Button>
      </div>

      {/* Collapsed sidebar: just the mark, which opens the details */}
      <SidebarMenu className="hidden group-data-[collapsible=icon]:flex">
        <SidebarMenuItem>
          <SidebarMenuButton size="lg" className="justify-center" tooltip={`About ${PRODUCT_NAME}`} onClick={() => setOpen(true)}>
            <Image src="/brand/cgmatrix-mark.svg" alt="" width={133} height={142} unoptimized className="size-7 shrink-0" />
            <span className="sr-only">About {PRODUCT_NAME}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>

      <DialogContent className="sm:max-w-md">
        <DialogHeader className="items-center gap-3 pt-2 text-center sm:text-center">
          <Image src="/brand/cgmatrix.svg" alt="" width={750} height={142} unoptimized className="h-10 w-auto" />
          <DialogTitle className="sr-only">About {PRODUCT_NAME}</DialogTitle>
          <DialogDescription className="text-sm">{PRODUCT_FULL_NAME}</DialogDescription>
        </DialogHeader>

        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-lg border bg-muted/40 p-3">
          <dt className="text-muted-foreground">Version</dt>
          <dd className="font-medium tabular-nums">V{version}</dd>
          <dt className="text-muted-foreground">Licensed to</dt>
          <dd className="min-w-0 font-medium break-words">{licensedTo}</dd>
        </dl>

        <div className="grid grid-cols-2 gap-3">
          <figure className="flex flex-col items-center gap-3 rounded-lg border bg-muted/40 p-4">
            <figcaption className="text-xs text-muted-foreground">A product of</figcaption>
            <Image src="/brand/pmv.svg" alt="PMV" width={381} height={516} unoptimized className="h-20 w-auto" />
            <span className="text-sm font-medium">PMV</span>
          </figure>
          <figure className="flex flex-col items-center gap-3 rounded-lg border bg-muted/40 p-4">
            <figcaption className="text-xs text-muted-foreground">Powered by</figcaption>
            <Image
              src="/brand/hms.svg"
              alt="HMS Digital Solutions"
              width={173}
              height={152}
              unoptimized
              className="h-20 w-auto"
            />
            <span className="text-center text-sm font-medium">HMS Digital Solutions</span>
          </figure>
        </div>

        <div className="flex items-center gap-3 rounded-lg border p-3">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-accent text-accent-foreground">
            <Mail className="size-4" />
          </span>
          <div className="min-w-0">
            <div className="text-xs text-muted-foreground">Support</div>
            <a
              href={`mailto:${SUPPORT_EMAIL}`}
              className="block truncate font-medium text-primary underline-offset-4 hover:underline"
            >
              {SUPPORT_EMAIL}
            </a>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
