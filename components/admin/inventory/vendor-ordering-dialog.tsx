"use client"

import { ExternalLink, Info, Mail, Phone } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { VendorLoginCard } from "./vendor-login-card"
import { ACCOUNT_TYPE_LABELS, ORDERING_METHOD_LABELS, type Vendor } from "@/lib/inventory/vendors"

export type OrderVendorInfo = Vendor & { credentialLabel: string | null }

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="whitespace-pre-line text-sm leading-relaxed text-foreground">{children}</dd>
    </div>
  )
}

export function VendorOrderingDialog({ vendor }: { vendor: OrderVendorInfo }) {
  const isShared = vendor.ordering_method === "online" && vendor.online_account_type === "shared"

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          <Info className="mr-1.5 h-4 w-4" aria-hidden="true" />
          Ordering info
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{vendor.name}</DialogTitle>
          <DialogDescription>How to place an order with this vendor.</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-5">
          <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
            <Detail label="Method">
              {vendor.ordering_method ? ORDERING_METHOD_LABELS[vendor.ordering_method] : "Not set"}
            </Detail>
            {vendor.online_account_type ? (
              <Detail label="Site account">{ACCOUNT_TYPE_LABELS[vendor.online_account_type]}</Detail>
            ) : null}
            {vendor.account_number ? <Detail label="Account #">{vendor.account_number}</Detail> : null}
            {vendor.ordering_url ? (
              <div className="sm:col-span-2">
                <Detail label="Ordering URL">
                  <a
                    href={vendor.ordering_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 break-all underline-offset-4 hover:underline"
                  >
                    {vendor.ordering_url}
                    <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="sr-only">(opens in a new tab)</span>
                  </a>
                </Detail>
              </div>
            ) : null}
            {vendor.ordering_notes ? (
              <div className="sm:col-span-2">
                <Detail label="Ordering notes">{vendor.ordering_notes}</Detail>
              </div>
            ) : null}
          </dl>

          {isShared ? (
            vendor.credential ? (
              <VendorLoginCard vendorId={vendor.id} updatedLabel={vendor.credentialLabel} allowRemove={false} />
            ) : (
              <p className="rounded-md border border-dashed border-border p-3 text-sm text-muted-foreground">
                No shared login stored for this vendor.
              </p>
            )
          ) : null}

          <section aria-labelledby={`contacts-${vendor.id}`} className="flex flex-col gap-2">
            <h3 id={`contacts-${vendor.id}`} className="text-sm font-semibold text-foreground">
              Contacts
            </h3>
            {vendor.contacts.length === 0 ? (
              <p className="text-sm text-muted-foreground">No contacts on file.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-border">
                {vendor.contacts.map((c, i) => (
                  <li key={i} className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0">
                    <span className="text-sm font-medium text-foreground">{c.name}</span>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
                      {c.phone ? (
                        <a
                          href={`tel:${c.phone.replace(/[^\d+]/g, "")}`}
                          className="flex items-center gap-1.5 hover:text-foreground"
                        >
                          <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                          {c.phone}
                        </a>
                      ) : null}
                      {c.email ? (
                        <a href={`mailto:${c.email}`} className="flex items-center gap-1.5 break-all hover:text-foreground">
                          <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                          {c.email}
                        </a>
                      ) : null}
                      {!c.phone && !c.email ? <span>No phone or email</span> : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </DialogContent>
    </Dialog>
  )
}
