"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { saveCompanyProfile } from "@/app/admin/settings/company-actions"

export interface CompanyProfile {
  legal_name: string | null
  dba_name: string | null
  fein: string | null
}

export function CompanyProfileForm({ profile }: { profile: CompanyProfile }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  function submit(form: FormData) {
    setError(null)
    startTransition(async () => {
      const res = await saveCompanyProfile({
        legalName: String(form.get("legalName") ?? ""),
        dbaName: String(form.get("dbaName") ?? ""),
        fein: String(form.get("fein") ?? ""),
      })
      if (!res.ok) {
        setError(res.error ?? "Could not save company details.")
        return
      }
      toast.success("Company details saved")
      router.refresh()
    })
  }

  return (
    <form action={submit} className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4 md:p-6">
      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="company-legal-name">Legal name</Label>
          <Input
            id="company-legal-name"
            name="legalName"
            maxLength={200}
            autoComplete="organization"
            defaultValue={profile.legal_name ?? ""}
            placeholder="Stubborn Goat Brewing LLC"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="company-dba">DBA name</Label>
          <Input
            id="company-dba"
            name="dbaName"
            maxLength={200}
            defaultValue={profile.dba_name ?? ""}
            placeholder="Stubborn Goat Brewing"
            aria-describedby="company-dba-help"
          />
          <p id="company-dba-help" className="text-xs leading-relaxed text-muted-foreground">
            The name you do business as, if different from the legal name.
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="company-fein">FEIN</Label>
          <Input
            id="company-fein"
            name="fein"
            inputMode="numeric"
            maxLength={12}
            defaultValue={profile.fein ?? ""}
            placeholder="12-3456789"
            aria-describedby="company-fein-help"
            className="font-mono"
          />
          <p id="company-fein-help" className="text-xs leading-relaxed text-muted-foreground">
            Federal Employer Identification Number. Only people who can manage settings see this page.
          </p>
        </div>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save company details"}
        </Button>
      </div>
    </form>
  )
}
