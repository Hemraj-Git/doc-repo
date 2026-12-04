import { NextResponse } from "next/server"
import { purgeDueTrash } from "@/lib/trash"

// Called daily by Vercel Cron (vercel.json), which sends "Authorization: Bearer $CRON_SECRET".
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new NextResponse("Unauthorized", { status: 401 })
  }
  try {
    const result = await purgeDueTrash()
    if (result.errors.length) console.error("Trash purge: some items could not be removed", result.errors)
    return NextResponse.json(result)
  } catch (err) {
    console.error(err)
    return NextResponse.json({ error: err instanceof Error ? err.message : "Purge failed" }, { status: 500 })
  }
}
