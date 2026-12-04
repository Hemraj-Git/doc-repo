import type { NextRequest } from "next/server"
import { updateSession } from "@/lib/supabase/proxy"

export async function proxy(request: NextRequest) {
  return updateSession(request)
}

export const config = {
  // /preview/* is the sandboxed renderer: static code, no data, loaded in an iframe.
  // /api/cron/* is called by Vercel Cron with CRON_SECRET, not a signed-in user.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|preview/|api/cron/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
}
