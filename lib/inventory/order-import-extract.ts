import "server-only"
import { generateText, Output } from "ai"
import { z } from "zod"
import type { SupabaseClient } from "@supabase/supabase-js"
import { INVOICE_MODELS } from "@/lib/inventory/invoice-extract"
import { defaultOrderUnit, type ProductUnit } from "@/lib/inventory/order-import"

const extractionSchema = z.object({
  vendor_order_number: z
    .string()
    .nullable()
    .describe("The order, confirmation, or PO number printed on the document, exactly as printed."),
  order_date: z.string().nullable().describe("Date the order was placed, as YYYY-MM-DD."),
  lines: z.array(
    z.object({
      vendor_item_code: z.string().nullable().describe("The vendor's item number / SKU / product code for this line."),
      description: z.string().describe("Line description as printed."),
      quantity: z.number().nullable().describe("Quantity ordered."),
      unit: z
        .enum(["case", "each"])
        .nullable()
        .describe("case if the quantity is in cases; each if in single bottles, cans, kegs, or items."),
      unit_price: z.number().nullable().describe("Price per unit (per case or per each, matching unit), if shown."),
      extended_price: z.number().nullable().describe("Line total as printed, if shown."),
      product_ref: z
        .string()
        .nullable()
        .describe("The ref (like P12) of the matching product from the catalog list, or null if none clearly matches."),
    }),
  ),
})

export type OrderExtraction = z.infer<typeof extractionSchema>

interface CatalogProduct {
  id: string
  brand: string
  name: string
  container_size: string
  units_per_case: number
  base_unit: string
  units: ProductUnit[]
  vendor_item_code: string | null
}

const SYSTEM = `You read purchase orders, order confirmations, and order emails (printed to PDF) for a craft brewery's bar and kitchen (beer, wine, spirits, mixers, food, cleaning and paper supplies).
Extract the order number, order date, and every product line that was ordered, exactly as printed. Do not invent values: use null for anything not on the document.
Leave out lines that are not products: deposits, delivery or fuel fees, taxes, subtotals, and totals.
Match each line to the catalog only when brand, product, and package size clearly agree. A vendor item code that equals the catalog code is a strong match.
Never match across different package sizes (e.g. a 1/2 bbl keg is not a 1/6 bbl keg; a 750ml is not a 1.75L).`

// Above this many products only the vendor's own products are sent to the reader.
const FULL_CATALOG_LIMIT = 400

async function extractOrder(pdf: Uint8Array, vendorName: string, catalog: CatalogProduct[]) {
  const catalogText = catalog
    .map(
      (p, i) =>
        `P${i + 1} | ${p.brand} ${p.name} | ${p.container_size} | ${p.units_per_case}/case${
          p.vendor_item_code ? ` | code ${p.vendor_item_code}` : ""
        }`,
    )
    .join("\n")

  let lastError: unknown
  for (const model of INVOICE_MODELS) {
    try {
      const { output } = await generateText({
        model,
        output: Output.object({ schema: extractionSchema }),
        system: SYSTEM,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: `Vendor: ${vendorName}\n\nCatalog products (ref | product | size | pack | our saved vendor code):\n${
                  catalogText || "(none)"
                }\n\nExtract the attached order.`,
              },
              { type: "file", mediaType: "application/pdf", data: pdf, filename: "order.pdf" },
            ],
          },
        ],
      })
      return { extraction: output, model }
    } catch (error) {
      console.error(`[order-imports] extraction with ${model} failed`, error)
      lastError = error
    }
  }
  throw lastError
}

function describeExtractionError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  if (/free tier|credit|quota|rate limit/i.test(message)) {
    return "The AI reading service is unavailable on the current AI Gateway plan or is out of credit. Add AI Gateway credit in Vercel, or enter the lines by hand."
  }
  return "The order couldn't be read automatically. Try again, or enter the lines by hand."
}

const normalizeCode = (code: string | null | undefined) => (code ?? "").replace(/\s+/g, "").toUpperCase()

type ProductRow = {
  id: string
  brand: string
  name: string
  container_size: string
  units_per_case: number
  base_unit: string
  vendor_id: string | null
  item_units: ProductUnit[] | null
}

/**
 * Reads an uploaded order PDF and replaces its lines. Matching prefers a saved
 * vendor item code over the model's suggestion; the model can only pick from
 * the catalog it was given, so it can't point at arbitrary ids.
 */
export async function processOrderImport(supabase: SupabaseClient, importId: string): Promise<{ ok: boolean; error?: string }> {
  const { data: imp } = await supabase
    .from("order_imports")
    .select("id, status, vendor_id, file_path, vendors(name)")
    .eq("id", importId)
    .maybeSingle()
  if (!imp) return { ok: false, error: "Uploaded order not found." }
  if (imp.status === "imported") return { ok: false, error: "This order was already imported." }

  const fail = async (message: string) => {
    await supabase
      .from("order_imports")
      .update({ status: "failed", extraction_error: message.slice(0, 500), updated_at: new Date().toISOString() })
      .eq("id", importId)
    return { ok: false, error: message }
  }

  const { data: file, error: downloadError } = await supabase.storage.from("invoices").download(imp.file_path)
  if (downloadError || !file) return fail("The uploaded file could not be found. Upload it again.")
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes.length < 5 || new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-") {
    return fail("That file isn't a PDF.")
  }

  const hashBuffer = await crypto.subtle.digest("SHA-256", bytes)
  const sha256 = Array.from(new Uint8Array(hashBuffer), (b) => b.toString(16).padStart(2, "0")).join("")
  const { data: duplicate } = await supabase
    .from("order_imports")
    .select("id, status")
    .eq("file_sha256", sha256)
    .neq("id", importId)
    .limit(1)
    .maybeSingle()
  if (duplicate) {
    return fail(
      duplicate.status === "imported"
        ? "This exact PDF was already imported as an order."
        : "This exact PDF was already uploaded. Open the earlier upload from the Orders page, or delete it first.",
    )
  }

  await supabase
    .from("order_imports")
    .update({ status: "extracting", file_sha256: sha256, extraction_error: null, updated_at: new Date().toISOString() })
    .eq("id", importId)

  const [{ data: vendorItems }, { data: productRows }] = await Promise.all([
    supabase.from("vendor_products").select("product_id, vendor_item_code").eq("vendor_id", imp.vendor_id),
    supabase
      .from("products")
      .select(
        "id, brand, name, container_size, units_per_case, base_unit, vendor_id, item_units!item_units_product_id_fkey(id, name, factor, is_purchase_unit)",
      )
      .limit(5000),
  ])

  const codeByProduct = new Map(
    (vendorItems ?? []).map((v) => [v.product_id as string, (v.vendor_item_code as string | null) ?? null]),
  )
  const all = ((productRows ?? []) as ProductRow[]).map<CatalogProduct & { fromVendor: boolean }>((p) => ({
    id: p.id,
    brand: p.brand,
    name: p.name,
    container_size: p.container_size,
    units_per_case: Number(p.units_per_case) || 1,
    base_unit: p.base_unit,
    units: (p.item_units ?? []).map((u) => ({ ...u, factor: Number(u.factor) })),
    vendor_item_code: codeByProduct.get(p.id) ?? null,
    fromVendor: p.vendor_id === imp.vendor_id || codeByProduct.has(p.id),
  }))
  const vendorFirst = [...all.filter((p) => p.fromVendor), ...all.filter((p) => !p.fromVendor)]
  const catalog = all.length <= FULL_CATALOG_LIMIT ? vendorFirst : vendorFirst.filter((p) => p.fromVendor)
  const productById = new Map(all.map((p) => [p.id, p]))
  const productByCode = new Map(
    all.filter((p) => p.vendor_item_code).map((p) => [normalizeCode(p.vendor_item_code), p.id]),
  )

  const vendor = Array.isArray(imp.vendors) ? imp.vendors[0] : imp.vendors
  let extraction: OrderExtraction
  let extractionModel: string
  try {
    const result = await extractOrder(bytes, (vendor as { name: string } | null)?.name ?? "Unknown vendor", catalog)
    extraction = result.extraction
    extractionModel = result.model
  } catch (error) {
    return fail(describeExtractionError(error))
  }

  const lines = extraction.lines.slice(0, 300).map((line, index) => {
    const code = line.vendor_item_code?.trim().slice(0, 60) || null
    const byCode = code ? productByCode.get(normalizeCode(code)) : undefined
    const refIndex = line.product_ref?.match(/^P(\d+)$/i)?.[1]
    const byAi = refIndex ? catalog[Number(refIndex) - 1]?.id : undefined
    const productId = byCode ?? byAi ?? null
    const quantity =
      line.quantity != null && Number.isFinite(line.quantity) && line.quantity >= 0 && line.quantity <= 100000
        ? line.quantity
        : null
    const product = productId ? productById.get(productId) : undefined
    const unit = product ? defaultOrderUnit(product, line.unit, quantity) : { unitId: null, quantity }
    const price = (n: number | null, max: number) => (n != null && Number.isFinite(n) && Math.abs(n) <= max ? n : null)
    return {
      import_id: importId,
      line_no: index + 1,
      vendor_item_code: code,
      description: line.description.trim().slice(0, 300) || "(no description)",
      quantity: unit.quantity != null && unit.quantity <= 100000 ? unit.quantity : quantity,
      unit_label: line.unit,
      unit_id: unit.unitId,
      unit_price: price(line.unit_price, 100000),
      extended_price: price(line.extended_price, 1000000),
      product_id: productId,
      match_source: byCode ? "code" : byAi ? "ai" : null,
      is_skipped: false,
    }
  })

  const validDate = extraction.order_date && /^\d{4}-\d{2}-\d{2}$/.test(extraction.order_date) ? extraction.order_date : null

  const { error: deleteError } = await supabase.from("order_import_lines").delete().eq("import_id", importId)
  if (deleteError) return fail("Couldn't replace the previous lines.")
  if (lines.length) {
    const { error: insertError } = await supabase.from("order_import_lines").insert(lines)
    if (insertError) {
      console.error("[order-imports] line insert failed", insertError)
      return fail("The order was read, but its lines couldn't be saved.")
    }
  }

  const { error: updateError } = await supabase
    .from("order_imports")
    .update({
      status: "needs_review",
      vendor_order_number: extraction.vendor_order_number?.trim().slice(0, 60) || null,
      order_date: validDate,
      extraction,
      extraction_model: extractionModel,
      extracted_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", importId)
  if (updateError) return fail("The order was read, but couldn't be saved.")

  return { ok: true }
}
