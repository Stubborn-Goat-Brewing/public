import { redirect } from "next/navigation"

export default function LegacyLocationsPage() {
  redirect("/admin/settings/locations")
}
