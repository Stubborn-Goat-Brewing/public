import "server-only"
import { generateText, Output } from "ai"
import { z } from "zod"
import type { SupabaseClient } from "@supabase/supabase-js"

// Tried in order. Both are available on the AI Gateway free tier and read PDFs (including scans).
export const INVOICE_MODELS = ["openai/gpt-5-mini", "google/gemini-2.5-flash"] as const

const money = z.number().nullable()

const extractionSchema = z.object({
  invoice_number: z.string().nullable().describe("The vendor's invoice number, exactly as printed."),
  invoice_date: z.string().nullable().describe("Invoice date as YYYY-MM-DD."),
  subtotal: money.describe("Subtotal before tax, deposits, and fees, if printed."),
  tax: money.describe(
    "Tax only when it is printed as a summary total beneath the lines. Null when tax appears as one of the invoice's line items.",
  ),
  deposits: money.describe("Total keg/case/bottle deposits charged, if printed separately."),
  discounts: money.describe(
    "Invoice-level discounts only (e.g. a whole-invoice promo or prompt-pay discount), as a positive number. Do not include discounts already taken on individual lines.",
  ),
  total: money.describe("Amount due / invoice total."),
  lines: z.array(
    z.object({
      line_type: z
        .enum(["product", "deposit", "credit", "fee", "tax", "other"])
        .describe(
          "product = an item sold; deposit = keg/case/bottle deposit; credit = return or credit; fee = delivery, fuel, or service charge; tax = a sales, excise, or other tax charge listed as a line item.",
        ),
      vendor_item_code: z.string().nullable().describe("The vendor's item number / SKU / product code for this line."),
      description: z.string().describe("Line description as printed."),
      quantity: z.number().nullable().describe("Quantity shipped/invoiced (not ordered, if both are shown)."),
      unit: z
        .enum(["case", "each"])
        .nullable()
        .describe("case if the quantity and price are per case; each if per single bottle, can, or keg."),
      list_unit_price: z
        .number()
        .nullable()
        .describe("Price per unit before any line discount, if the invoice shows one. Null if only a single price is shown."),
      unit_discount: z
        .number()
        .nullable()
        .describe("Discount per unit taken on this line, as a positive number. Convert a line discount total to per-unit by dividing by quantity."),
      unit_price: z.number().nullable().describe("Net price per unit after any line discount, before deposits."),
      extended_price: z.number().nullable().describe("Line total as printed."),
      product_ref: z
        .string()
        .nullable()
        .describe("The ref (like P12) of the matching product from the catalog list, or null if none clearly matches."),
    }),
  ),
})

export type InvoiceExtraction = z.infer<typeof extractionSchema>

export interface CatalogProduct {
  id: string
  brand: string
  name: string
  container_size: string
  units_per_case: number
  vendor_item_code: string | null
}

const SYSTEM = `You read supplier invoices for a craft brewery's bar (beer, wine, spirits, mixers, supplies).
Extract the header totals and every line exactly as printed. Do not invent values: use null for anything not on the invoice.
Credits and returns are negative amounts. Keep deposits on their own lines with line_type "deposit" rather than adding them to product prices.
Tax is counted once. If the invoice lists tax as a line item, give that line line_type "tax" and leave the header tax null. Only fill the header tax when tax is printed as a summary total and not as a line.
Match each product line to the catalog only when brand, product, and package size clearly agree. A vendor item code that equals the catalog code is a strong match.
Never match across different package sizes (e.g. a 1/2 bbl keg is not a 1/6 bbl keg; a 750ml is not a 1.75L).`

export async function extractInvoice(pdf: Uint8Array, vendorName: string, catalog: CatalogProduct[]) {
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
                text: `Vendor: ${vendorName}\n\nCatalog products we may buy from this vendor (ref | product | size | pack | our saved vendor code):\n${
                  catalogText || "(none)"
                }\n\nExtract the attached invoice.`,
              },
              { type: "file", mediaType: "application/pdf", data: pdf, filename: "invoice.pdf" },
            ],
          },
        ],
      })
      return { extraction: output, model }
    } catch (error) {
      console.error(`[invoices] extraction with ${model} failed`, error)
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
  return "The invoice couldn't be read automatically. Try again, or enter the lines by hand."
}

const normalizeCode = (code: string | null | undefined) => (code ?? "").replace(/\s+/g, "").toUpperCase()

/**
 * Runs extraction for an uploaded invoice and replaces its lines. Matching
 * prefers a saved vendor item code over the model's suggestion; the model can
 * only pick from the catalog it was given, so it can't point at arbitrary ids.
 */
export async function processInvoice(supabase: SupabaseClient, invoiceId: string): Promise<{ ok: boolean; error?: string }> {
  const { data: invoice } = await supabase
    .from("invoices")
    .select("id, status, vendor_id, purchase_order_id, file_path, vendors(name)")
    .eq("id", invoiceId)
    .maybeSingle()
  if (!invoice) return { ok: false, error: "Invoice not found." }
  if (invoice.status === "approved") return { ok: false, error: "Approved invoices can't be re-read. Reopen it first." }

  const fail = async (message: string) => {
    await supabase
      .from("invoices")
      .update({ status: "failed", extraction_error: message.slice(0, 500), updated_at: new Date().toISOString() })
      .eq("id", invoiceId)
    return { ok: false, error: message }
  }

  const { data: file, error: downloadError } = await supabase.storage.from("invoices").download(invoice.file_path)
  if (downloadError || !file) return fail("The uploaded file could not be found. Upload it again.")
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes.length < 5 || new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-") {
    return fail("That file isn't a PDF.")
  }

  const hashBuffer = await crypto.subtle.digest("SHA-256", bytes)
  const sha256 = Array.from(new Uint8Array(hashBuffer), (b) => b.toString(16).padStart(2, "0")).join("")
  const { data: duplicate } = await supabase
    .from("invoices")
    .select("id, invoice_number")
    .eq("file_sha256", sha256)
    .neq("id", invoiceId)
    .maybeSingle()
  if (duplicate) {
    return fail(`This exact PDF was already uploaded${duplicate.invoice_number ? ` as invoice ${duplicate.invoice_number}` : ""}.`)
  }

  await supabase
    .from("invoices")
    .update({ status: "extracting", file_sha256: sha256, extraction_error: null, updated_at: new Date().toISOString() })
    .eq("id", invoiceId)

  const [{ data: vendorItems }, { data: vendorProducts }, { data: orderLines }] = await Promise.all([
    supabase.from("vendor_products").select("product_id, vendor_item_code").eq("vendor_id", invoice.vendor_id),
    supabase
      .from("bar_products")
      .select("id, brand, name, container_size, units_per_case")
      .eq("vendor_id", invoice.vendor_id),
    invoice.purchase_order_id
      ? supabase
          .from("purchase_order_lines")
          .select("id, product_id")
          .eq("purchase_order_id", invoice.purchase_order_id)
      : Promise.resolve({ data: [] as { id: string; product_id: string }[] }),
  ])

  const codeByProduct = new Map((vendorItems ?? []).map((v) => [v.product_id as string, v.vendor_item_code as string | null]))
  const productIds = new Set<string>([
    ...(vendorProducts ?? []).map((p) => p.id as string),
    ...codeByProduct.keys(),
    ...(orderLines ?? []).map((l) => l.product_id as string),
  ])
  const missing = [...productIds].filter((id) => !(vendorProducts ?? []).some((p) => p.id === id))
  const { data: extraProducts } = missing.length
    ? await supabase.from("bar_products").select("id, brand, name, container_size, units_per_case").in("id", missing)
    : { data: [] }

  const catalog: CatalogProduct[] = [...(vendorProducts ?? []), ...(extraProducts ?? [])].map((p) => ({
    id: p.id,
    brand: p.brand,
    name: p.name,
    container_size: p.container_size,
    units_per_case: p.units_per_case,
    vendor_item_code: codeByProduct.get(p.id) ?? null,
  }))
  const productByCode = new Map(
    catalog.filter((p) => p.vendor_item_code).map((p) => [normalizeCode(p.vendor_item_code), p.id]),
  )
  const orderLineByProduct = new Map((orderLines ?? []).map((l) => [l.product_id as string, l.id as string]))

  const vendor = Array.isArray(invoice.vendors) ? invoice.vendors[0] : invoice.vendors
  let extraction: InvoiceExtraction
  let extractionModel: string
  try {
    const result = await extractInvoice(bytes, (vendor as { name: string } | null)?.name ?? "Unknown vendor", catalog)
    extraction = result.extraction
    extractionModel = result.model
  } catch (error) {
    return fail(describeExtractionError(error))
  }

  const lines = extraction.lines.slice(0, 300).map((rawLine, index) => {
    const looksLikeTax = (rawLine.line_type === "fee" || rawLine.line_type === "other") && /\btax/i.test(rawLine.description)
    const line = looksLikeTax ? { ...rawLine, line_type: "tax" as const } : rawLine
    const code = line.vendor_item_code?.trim().slice(0, 60) || null
    let productId: string | null = null
    let matchSource: "code" | "ai" | null = null
    if (line.line_type === "product") {
      const byCode = code ? productByCode.get(normalizeCode(code)) : undefined
      const refIndex = line.product_ref?.match(/^P(\d+)$/i)?.[1]
      const byAi = refIndex ? catalog[Number(refIndex) - 1]?.id : undefined
      if (byCode) {
        productId = byCode
        matchSource = "code"
      } else if (byAi) {
        productId = byAi
        matchSource = "ai"
      }
    }
    return {
      invoice_id: invoiceId,
      line_no: index + 1,
      line_type: line.line_type,
      vendor_item_code: code,
      description: line.description.trim().slice(0, 300) || "(no description)",
      quantity: line.quantity,
      unit: line.unit,
      list_unit_price: line.list_unit_price,
      unit_discount: line.unit_discount !== null && line.unit_discount > 0 ? line.unit_discount : null,
      unit_price:
        line.unit_price ??
        (line.list_unit_price !== null ? line.list_unit_price - (line.unit_discount ?? 0) : null),
      extended_price: line.extended_price,
      product_id: productId,
      purchase_order_line_id: productId ? (orderLineByProduct.get(productId) ?? null) : null,
      match_source: matchSource,
    }
  })

  const hasTaxLines = lines.some((line) => line.line_type === "tax")
  const validDate = extraction.invoice_date && /^\d{4}-\d{2}-\d{2}$/.test(extraction.invoice_date) ? extraction.invoice_date : null

  const { error: deleteError } = await supabase.from("invoice_lines").delete().eq("invoice_id", invoiceId)
  if (deleteError) return fail("Couldn't replace the previous lines.")
  if (lines.length) {
    const { error: insertError } = await supabase.from("invoice_lines").insert(lines)
    if (insertError) {
      console.error("[invoices] line insert failed", insertError)
      return fail("The invoice was read, but its lines couldn't be saved.")
    }
  }

  const { error: updateError } = await supabase
    .from("invoices")
    .update({
      status: "needs_review",
      invoice_number: extraction.invoice_number?.trim().slice(0, 60) || null,
      invoice_date: validDate,
      subtotal: extraction.subtotal,
      tax: hasTaxLines ? null : extraction.tax,
      deposits: extraction.deposits,
      discounts: extraction.discounts === null ? null : Math.abs(extraction.discounts),
      total: extraction.total,
      extraction,
      extraction_model: extractionModel,
      extracted_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", invoiceId)
  if (updateError) return fail("The invoice was read, but couldn't be saved.")

  return { ok: true }
}
