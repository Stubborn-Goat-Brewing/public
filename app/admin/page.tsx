import Link from "next/link"
import { ArrowRight } from "lucide-react"
import { requireAdmin } from "@/lib/admin/guard"
import { AdminShell } from "@/components/admin/admin-shell"
import { ADMIN_WORKFLOWS } from "@/lib/admin/workflows"

export const metadata = {
  title: "Admin | Stubborn Goat Brewing",
  robots: { index: false, follow: false },
}

/**
 * Admin landing page. This route must exist: middleware bounces signed-out
 * visitors to `/admin/login?next=/admin`, and sign-in returns them here.
 */
export default async function AdminHomePage() {
  const { email } = await requireAdmin()

  return (
    <AdminShell email={email}>
      <div className="mb-8">
        <h1 className="text-balance text-2xl font-semibold text-foreground">What are you working on?</h1>
        <p className="mt-1 text-pretty text-sm leading-relaxed text-muted-foreground">
          Pick a workflow to get started. You can switch anytime from the top menu.
        </p>
      </div>

      <ul className="grid gap-4 md:grid-cols-2">
        {ADMIN_WORKFLOWS.map((workflow) => {
          const Icon = workflow.icon
          return (
            <li key={workflow.id} className="relative flex flex-col gap-5 rounded-lg border border-border bg-card p-6 text-card-foreground transition-colors focus-within:border-primary hover:border-primary">
              <div className="flex items-start gap-4">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <div className="flex flex-col gap-1">
                  <h2 className="text-lg font-semibold">
                    <Link href={workflow.home} className="after:absolute after:inset-0 focus-visible:outline-none">
                      {workflow.label}
                    </Link>
                  </h2>
                  <p className="text-pretty text-sm leading-relaxed text-muted-foreground">{workflow.description}</p>
                </div>
              </div>

              <div className="mt-auto flex items-end justify-between gap-4 border-t border-border pt-4">
                <ul aria-label={`${workflow.label} pages`} className="relative z-10 flex flex-wrap gap-x-4 gap-y-1">
                  {workflow.pages.map((page) => (
                    <li key={page.href}>
                      <Link
                        href={page.href}
                        className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                      >
                        {page.label}
                      </Link>
                    </li>
                  ))}
                </ul>
                <ArrowRight className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
              </div>
            </li>
          )
        })}
      </ul>
    </AdminShell>
  )
}
