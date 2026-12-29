import { revalidatePath } from "next/cache"
import { getAdminSession } from "@/lib/admin/guard"
import { processInvoice } from "@/lib/inventory/invoice-extract"

// Reading a multi-page scanned invoice can take a minute or more.
export const maxDuration = 300

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ ok: false, error: "Invalid invoice." }, { status: 400 })

  const session = await getAdminSession(["orders.manage", "invoices.approve"])
  if (!session) {
    return Response.json({ ok: false, error: "You do not have permission to do that." }, { status: 403 })
  }

  const result = await processInvoice(session.supabase, id)
  revalidatePath("/admin/inventory", "layout")
  return Response.json(result, { status: result.ok ? 200 : 422 })
}
