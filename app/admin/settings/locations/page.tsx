import { redirect } from "next/navigation"

export default function LegacySettingsLocationsPage() {
  redirect("/admin/settings/company")
}
