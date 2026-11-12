"use client"

import { useRef, useTransition } from "react"
import { ImageIcon, Loader2, Trash2, Upload } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { setInstituteLogo } from "./actions"

type Props = {
  kind: "full" | "short"
  logoUrl: string | null
  canEdit: boolean
}

const COPY = {
  full: {
    title: "Logo",
    description:
      "Shown at the top of the sidebar, on the public verification portal and on verification slips. A wide logo works best. PNG or JPEG, up to 800 KB.",
    empty: "No logo",
    alt: "Institute logo",
  },
  short: {
    title: "Short logo",
    description:
      "A small square version (for example just the emblem), shown when the sidebar is collapsed. Without it, the left part of the main logo is used. PNG or JPEG, up to 800 KB.",
    empty: "No short logo",
    alt: "Institute short logo",
  },
} as const

/** One of the institute's logos: the main (wide) logo or the short (square) one. */
export function LogoCard({ kind, logoUrl, canEdit }: Props) {
  const copy = COPY[kind]
  const input = useRef<HTMLInputElement>(null)
  const [pending, startTransition] = useTransition()

  const save = (file: File | null) =>
    startTransition(async () => {
      const data = new FormData()
      data.set("kind", kind)
      if (file) data.set("logo", file)
      const result = await setInstituteLogo(data)
      if (!result.ok) return void toast.error(result.error)
      toast.success(file ? `${copy.title} updated` : `${copy.title} removed`)
    })

  return (
    <Card className="max-w-3xl">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ImageIcon className="size-4" /> {copy.title}
        </CardTitle>
        <CardDescription>{copy.description}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-4">
        <div className={`flex h-20 items-center justify-center rounded-lg border bg-muted/30 ${kind === "short" ? "w-20" : "w-40"}`}>
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- from the public branding bucket
            <img src={logoUrl} alt={copy.alt} className={`max-h-16 object-contain ${kind === "short" ? "max-w-16" : "max-w-36"}`} />
          ) : (
            <span className="px-1 text-center text-xs text-muted-foreground">{copy.empty}</span>
          )}
        </div>
        {canEdit && (
          <div className="flex gap-2">
            <input
              ref={input}
              type="file"
              accept="image/png,image/jpeg"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ""
                if (f) save(f)
              }}
            />
            <Button variant="outline" onClick={() => input.current?.click()} disabled={pending}>
              {pending ? <Loader2 className="animate-spin" /> : <Upload />}
              {logoUrl ? "Replace" : "Upload"}
            </Button>
            {logoUrl && (
              <Button variant="ghost" onClick={() => save(null)} disabled={pending}>
                <Trash2 /> Remove
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
