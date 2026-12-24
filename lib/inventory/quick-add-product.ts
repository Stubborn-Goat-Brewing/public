import "server-only"
import { revalidatePath } from "next/cache"
import { z } from "zod"
import type { SupabaseClient } from "@supabase/supabase-js"
import { slugify } from "@/lib/inventory/item-setup"
import { saveProduct } from "@/app/admin/inventory/actions"

export type QuickAddedProduct = {
  id: string
  label: string
  units_per_case: number
  order_unit: "case" | "each" | "either"
  vendor_item_code: string | null
}

const newName = z
  .string()
  .transform((v) => v.trim().replace(/\s+/g, " "))
  .pipe(z.string().max(80, "Category names are 80 characters or fewer."))
  .nullable()
  .transform((v) => v || null)

export const quickAddFields = z.object({
  brand: z.string(),
  name: z.string(),
  categoryId: z.number().int().positive().nullable(),
  newCategory: newName,
  subcategoryId: z.number().int().positive().nullable(),
  newSubcategory: newName,
  container_size: z.string(),
  units_per_case: z.number(),
  order_unit: z.enum(["case", "each", "either"], { error: "Choose how this product is ordered." }),
  vendor_item_code: z
    .string()
    .trim()
    .max(60, "Item numbers are 60 characters or fewer.")
    .nullable()
    .transform((v) => v || null),
})

export type QuickAddInput = z.infer<typeof quickAddFields>

export type QuickAddResult = {
  ok: boolean
  error?: string
  id?: string
  product?: QuickAddedProduct
  warning?: string
}

/**
 * Creates a catalog product for a document line (invoice or uploaded order).
 * The caller authorizes the request and supplies the vendor from the document;
 * saveProduct does the full validation and Item ID. A new category,
 * subcategory, or container size can be created inline.
 */
export async function createQuickProduct(
  supabase: SupabaseClient,
  vendorId: string,
  v: QuickAddInput,
): Promise<QuickAddResult> {
  if (!v.categoryId && !v.newCategory) return { ok: false, error: "Choose or add a category." }

  // Resolve the category, reusing an existing one with the same name.
  let category: { id: number; slug: string } | null = null
  if (v.categoryId) {
    const { data } = await supabase.from("inventory_categories").select("id, slug").eq("id", v.categoryId).maybeSingle()
    if (!data) return { ok: false, error: "That category no longer exists." }
    category = data
  } else if (v.newCategory) {
    const { data: existing } = await supabase
      .from("inventory_categories")
      .select("id, slug")
      .ilike("name", v.newCategory.replace(/[%_\\]/g, "\\$&"))
      .maybeSingle()
    if (existing) {
      category = existing
    } else {
      const slug = slugify(v.newCategory)
      if (slug.length < 2) return { ok: false, error: "Use at least two letters or numbers in the category name." }
      const { data, error } = await supabase
        .from("inventory_categories")
        .insert({ name: v.newCategory, slug })
        .select("id, slug")
        .single()
      if (error) {
        return { ok: false, error: error.code === "23505" ? "A category with that name already exists." : "Couldn't add the category." }
      }
      category = data
    }
  }
  if (!category) return { ok: false, error: "Choose or add a category." }

  let subcategory: { id: number; name: string } | null = null
  if (v.subcategoryId) {
    const { data } = await supabase
      .from("inventory_subcategories")
      .select("id, name")
      .eq("id", v.subcategoryId)
      .eq("category_id", category.id)
      .maybeSingle()
    if (!data) return { ok: false, error: "That subcategory isn't part of the chosen category." }
    subcategory = data
  } else if (v.newSubcategory) {
    const { data: existing } = await supabase
      .from("inventory_subcategories")
      .select("id, name")
      .eq("category_id", category.id)
      .ilike("name", v.newSubcategory.replace(/[%_\\]/g, "\\$&"))
      .maybeSingle()
    if (existing) {
      subcategory = existing
    } else {
      const { data, error } = await supabase
        .from("inventory_subcategories")
        .insert({ category_id: category.id, name: v.newSubcategory })
        .select("id, name")
        .single()
      if (error) return { ok: false, error: "Couldn't add the subcategory." }
      subcategory = data
    }
  }

  if (!subcategory) return { ok: false, error: "Choose or add a subcategory." }

  // Reuse an existing container size's spelling when only the case differs.
  let containerSize = v.container_size.trim().replace(/\s+/g, " ")
  if (containerSize) {
    const { data: sizeMatch } = await supabase
      .from("products")
      .select("container_size")
      .ilike("container_size", containerSize.replace(/[%_\\]/g, "\\$&"))
      .limit(1)
      .maybeSingle()
    if (sizeMatch?.container_size) containerSize = sizeMatch.container_size as string
  }

  const saved = await saveProduct({
    vendor_id: vendorId,
    brand: v.brand,
    name: v.name,
    subcategory_id: subcategory.id,
    container_size: containerSize,
    units_per_case: v.units_per_case,
    order_unit: v.order_unit,
    status: "carry",
    notes: null,
    locations: [],
  })
  if (!saved.ok || !saved.id) return { ok: false, error: saved.error ?? "Couldn't add the product." }

  let warning: string | undefined
  let code = v.vendor_item_code
  if (code) {
    const { error } = await supabase.from("vendor_products").insert({
      product_id: saved.id,
      vendor_id: vendorId,
      vendor_item_code: code,
    })
    if (error) {
      warning =
        error.code === "23505"
          ? `Item # ${code} is already assigned to another product for this vendor, so it wasn't saved on the new product.`
          : "The product was added, but its item # couldn't be saved."
      code = null
    }
  }

  revalidatePath("/admin/inventory", "layout")
  return {
    ok: true,
    id: saved.id,
    warning,
    product: {
      id: saved.id,
      label: `${v.brand.trim()} ${v.name.trim()} (${containerSize})`,
      units_per_case: v.units_per_case,
      order_unit: v.order_unit,
      vendor_item_code: code,
    },
  }
}
