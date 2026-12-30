export const ORDERING_METHODS = ["online", "email", "text", "phone"] as const
export type OrderingMethod = (typeof ORDERING_METHODS)[number]

export const ORDERING_METHOD_LABELS: Record<OrderingMethod, string> = {
  online: "Online",
  email: "Email",
  text: "Text message",
  phone: "Phone call",
}

export const ACCOUNT_TYPES = ["shared", "individual"] as const
export type AccountType = (typeof ACCOUNT_TYPES)[number]

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  shared: "Shared account",
  individual: "Individual accounts",
}

export const CONTACT_ROLES = ["ordering", "sales", "billing", "service", "account_manager", "other"] as const
export type ContactRole = (typeof CONTACT_ROLES)[number]

export const CONTACT_ROLE_LABELS: Record<ContactRole, string> = {
  ordering: "Ordering",
  sales: "Sales",
  billing: "Billing",
  service: "Service",
  account_manager: "Account manager",
  other: "Other",
}

export const MAX_VENDOR_CONTACTS = 20

export interface VendorContact {
  name: string
  title: string | null
  company: string | null
  phone: string | null
  email: string | null
  roles: ContactRole[]
}

export interface VendorCredentialMeta {
  updated_at: string
  updated_by: string | null
}

export interface Vendor {
  id: string
  name: string
  code: string
  website: string | null
  phone: string | null
  email: string | null
  provides_products: boolean
  provides_services: boolean
  ordering_url: string | null
  ordering_method: OrderingMethod | null
  online_account_type: AccountType | null
  account_number: string | null
  address: string | null
  ordering_notes: string | null
  notes: string | null
  is_active: boolean
  contacts: VendorContact[]
  credential: VendorCredentialMeta | null
}

/** Columns for loading a vendor with its contacts and (non-secret) login metadata. */
export const VENDOR_SELECT =
  "id, name, code, website, phone, email, provides_products, provides_services, ordering_url, ordering_method, online_account_type, account_number, address, ordering_notes, notes, is_active, vendor_contacts(name, title, company, phone, email, roles, sort_order), vendor_ordering_credentials(updated_at, updated_by)"

type RawVendor = Omit<Vendor, "contacts" | "credential"> & {
  vendor_contacts: (VendorContact & { sort_order: number })[] | null
  vendor_ordering_credentials: VendorCredentialMeta | VendorCredentialMeta[] | null
}

export function normalizeVendor(raw: unknown): Vendor {
  const { vendor_contacts, vendor_ordering_credentials, ...rest } = raw as RawVendor
  const credential = Array.isArray(vendor_ordering_credentials)
    ? (vendor_ordering_credentials[0] ?? null)
    : vendor_ordering_credentials
  return {
    ...rest,
    contacts: [...(vendor_contacts ?? [])]
      .sort((a, b) => a.sort_order - b.sort_order)
      .map(({ name, title, company, phone, email, roles }) => ({
        name,
        title: title ?? null,
        company: company ?? null,
        phone,
        email,
        roles: sortRoles(roles ?? []),
      })),
    credential,
  }
}

export function sortRoles(roles: readonly string[]): ContactRole[] {
  return CONTACT_ROLES.filter((r) => roles.includes(r))
}

/** Contacts tagged for ordering, falling back to everyone when none are tagged. */
export function orderingContacts(contacts: VendorContact[]): VendorContact[] {
  const tagged = contacts.filter((c) => c.roles.includes("ordering"))
  return tagged.length > 0 ? tagged : contacts
}

export function vendorTypeLabel(v: Pick<Vendor, "provides_products" | "provides_services">): string {
  if (v.provides_products && v.provides_services) return "Products & services"
  return v.provides_services ? "Services" : "Products"
}

export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === "https:" || url.protocol === "http:"
  } catch {
    return false
  }
}
