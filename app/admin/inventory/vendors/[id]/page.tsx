import Link from "next/link"
import { notFound } from "next/navigation"
import { requireAdmin } from "@/lib/admin/guard"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader, InventorySubnav } from "@/components/admin/inventory/inventory-subnav"
import { ProductStatusBadge } from "@/components/admin/inventory/status-badge"
import { EditVendorButton, type Vendor } from "@/components/admin/inventory/vendors-table"
import { Badge } from "@/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { ProductStatus } from "@/lib/inventory/format"

export const metadata = {
  title: "Vendor | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

interface ProductSummary {
  id: string
  sku: string
  brand: string
  name: string
  container_size: string
  category: string
  status: ProductStatus
  vendor_id: string
}

interface HistoryRow {
  started_at: string
  ended_at: string | null
  bar_products: ProductSummary
}

const dateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" })
const formatDate = (iso: string) => dateFormat.format(new Date(iso))

export default async function VendorDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const { email, supabase } = await requireAdmin()

  const { data: vendor } = await supabase
    .from("vendors")
    .select(
      "id, name, code, contact_name, email, phone, website, account_number, address, ordering_notes, notes, is_active",
    )
    .eq("id", id)
    .maybeSingle()
  if (!vendor) notFound()

  const [{ data: current }, { data: history }, { data: vendors }] = await Promise.all([
    supabase
      .from("bar_products")
      .select("id, sku, brand, name, container_size, category, status, vendor_id")
      .eq("vendor_id", id)
      .order("brand")
      .order("name"),
    supabase
      .from("bar_product_vendor_history")
      .select("started_at, ended_at, bar_products!inner(id, sku, brand, name, container_size, category, status, vendor_id)")
      .eq("vendor_id", id)
      .order("started_at", { ascending: false }),
    supabase.from("vendors").select("id, name"),
  ])

  const vendorName = new Map((vendors ?? []).map((v) => [v.id as string, v.name as string]))
  const historyRows = (history ?? []) as unknown as HistoryRow[]
  const sourcedSince = new Map<string, string>()
  for (const h of historyRows) if (!h.ended_at) sourcedSince.set(h.bar_products.id, h.started_at)

  // Products sourced here before but now bought elsewhere; latest stint per product.
  const past = new Map<string, HistoryRow>()
  for (const h of historyRows) {
    if (!h.ended_at || h.bar_products.vendor_id === id || past.has(h.bar_products.id)) continue
    past.set(h.bar_products.id, h)
  }

  const v = vendor as Vendor
  const contact = [
    ["Contact", v.contact_name],
    ["Email", v.email],
    ["Phone", v.phone],
    ["Account #", v.account_number],
    ["Website", v.website],
    ["Address", v.address],
    ["Ordering", v.ordering_notes],
    ["Notes", v.notes],
  ].filter(([, value]) => value) as [string, string][]

  return (
    <AdminShell email={email}>
      <InventoryHeader
        title={v.name}
        description={
          <>
            Vendor code <span className="font-mono">{v.code}</span>
            {!v.is_active ? (
              <Badge variant="outline" className="ml-2">
                Inactive
              </Badge>
            ) : null}
          </>
        }
        actions={<EditVendorButton vendor={v} />}
      />
      <InventorySubnav />

      <div className="flex flex-col gap-8">
        <section aria-labelledby="vendor-info-heading" className="rounded-lg border border-border bg-card p-4">
          <h2 id="vendor-info-heading" className="sr-only">
            Vendor information
          </h2>
          {contact.length === 0 ? (
            <p className="text-sm text-muted-foreground">No contact details yet. Use Edit vendor to add them.</p>
          ) : (
            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
              {contact.map(([label, value]) => (
                <div key={label} className="flex flex-col gap-0.5">
                  <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
                  <dd className="whitespace-pre-line text-sm leading-relaxed text-foreground">
                    {label === "Email" ? (
                      <a href={`mailto:${value}`} className="underline-offset-4 hover:underline">
                        {value}
                      </a>
                    ) : (
                      value
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </section>

        <section aria-labelledby="current-heading">
          <h2 id="current-heading" className="mb-3 text-lg font-semibold text-foreground">
            Currently sourced ({current?.length ?? 0})
          </h2>
          <ProductTable
            empty="No products are currently bought from this vendor."
            rows={((current ?? []) as ProductSummary[]).map((p) => ({
              product: p,
              detail: sourcedSince.has(p.id) ? `Since ${formatDate(sourcedSince.get(p.id)!)}` : "—",
            }))}
            detailLabel="Sourced"
          />
        </section>

        <section aria-labelledby="past-heading">
          <h2 id="past-heading" className="mb-3 text-lg font-semibold text-foreground">
            Previously sourced ({past.size})
          </h2>
          <ProductTable
            empty="No products have moved to another vendor yet."
            rows={[...past.values()].map((h) => ({
              product: h.bar_products,
              detail: `${formatDate(h.started_at)} – ${formatDate(h.ended_at!)}`,
              extra: vendorName.get(h.bar_products.vendor_id),
            }))}
            detailLabel="Sourced here"
            extraLabel="Now from"
          />
        </section>
      </div>
    </AdminShell>
  )
}

function ProductTable({
  rows,
  empty,
  detailLabel,
  extraLabel,
}: {
  rows: { product: ProductSummary; detail: string; extra?: string }[]
  empty: string
  detailLabel: string
  extraLabel?: string
}) {
  const columns = extraLabel ? 6 : 5
  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Product</TableHead>
            <TableHead>Category</TableHead>
            <TableHead>{detailLabel}</TableHead>
            {extraLabel ? <TableHead>{extraLabel}</TableHead> : null}
            <TableHead>Status</TableHead>
            <TableHead>
              <span className="sr-only">History</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={columns} className="py-6 text-center text-muted-foreground">
                {empty}
              </TableCell>
            </TableRow>
          ) : (
            rows.map(({ product: p, detail, extra }) => (
              <TableRow key={p.id}>
                <TableCell>
                  <span className="font-medium text-foreground">{p.name}</span>
                  <span className="block text-xs leading-relaxed text-muted-foreground">{p.brand}</span>
                  <span className="block text-xs leading-relaxed text-muted-foreground">{p.container_size}</span>
                  <span className="block font-mono text-xs leading-relaxed text-muted-foreground">{p.sku}</span>
                </TableCell>
                <TableCell className="whitespace-nowrap">{p.category}</TableCell>
                <TableCell className="whitespace-nowrap text-muted-foreground">{detail}</TableCell>
                {extraLabel ? (
                  <TableCell>
                    <Link
                      href={`/admin/inventory/vendors/${p.vendor_id}`}
                      className="text-foreground underline-offset-4 hover:underline"
                    >
                      {extra ?? "—"}
                    </Link>
                  </TableCell>
                ) : null}
                <TableCell>
                  <ProductStatusBadge status={p.status} />
                </TableCell>
                <TableCell className="text-right">
                  <Link
                    href={`/admin/inventory/products/${p.id}`}
                    className="text-sm text-foreground underline-offset-4 hover:underline"
                  >
                    History
                  </Link>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  )
}
