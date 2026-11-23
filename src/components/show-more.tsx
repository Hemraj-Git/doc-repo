import Link from "@/components/intent-link"
import { ChevronDown } from "lucide-react"
import { buttonVariants } from "@/components/ui/button"

/** Lists start with this many rows; each "Show more" adds another page. */
export const PAGE_SIZE = 50
const MAX_ROWS = 1000

/** Reads a "show N rows" search param, clamped to whole pages. */
export function shownRows(value: string | string[] | undefined) {
  const n = Number(Array.isArray(value) ? value[0] : value)
  return Number.isInteger(n) && n > PAGE_SIZE ? Math.min(Math.ceil(n / PAGE_SIZE) * PAGE_SIZE, MAX_ROWS) : PAGE_SIZE
}

/** The page's current search params as strings, minus `show`, so "Show more" keeps the filters. */
export function filterParams(params: Record<string, string | string[] | undefined>, drop = "show") {
  return Object.fromEntries(Object.entries(params).filter((e): e is [string, string] => e[0] !== drop && typeof e[1] === "string" && e[1] !== ""))
}

/**
 * Links to the same page showing one more page of rows. `params` are the other
 * search params to keep: filters (strings), or another list's length (numbers,
 * e.g. on the Requirements page).
 */
export function ShowMore({
  shown,
  param = "show",
  params = {},
  limitNote = "Use Search to find older documents.",
}: {
  shown: number
  param?: string
  params?: Record<string, string | number | undefined>
  limitNote?: string
}) {
  if (shown >= MAX_ROWS) {
    return <p className="text-center text-xs text-muted-foreground">Showing the first {MAX_ROWS}. {limitNote}</p>
  }
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries({ ...params, [param]: shown + PAGE_SIZE })) {
    if (typeof v === "number" ? v > PAGE_SIZE : v) qs.set(k, String(v))
  }
  return (
    <div className="flex justify-center">
      <Link href={`?${qs}`} scroll={false} className={buttonVariants({ variant: "outline", size: "sm" })}>
        <ChevronDown /> Show more
      </Link>
    </div>
  )
}
