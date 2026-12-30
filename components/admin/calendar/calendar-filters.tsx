import Link from "next/link"
import { cn } from "@/lib/utils"

interface Props {
  view: "week" | "month"
  locationId: number | null
  locations: { id: number; name: string }[]
  weekHref: string
  monthHref: string
  locationHref: (id: number | null) => string
}

function Segment({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
        active ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </Link>
  )
}

export function CalendarFilters({ view, locationId, locations, weekHref, monthHref, locationHref }: Props) {
  return (
    <>
      <nav aria-label="Calendar view" className="flex items-center gap-1 rounded-lg bg-muted p-1">
        <Segment href={weekHref} active={view === "week"}>
          Week
        </Segment>
        <Segment href={monthHref} active={view === "month"}>
          Month
        </Segment>
      </nav>
      {locations.length > 1 ? (
        <nav aria-label="Location" className="flex flex-wrap items-center gap-1 rounded-lg bg-muted p-1">
          <Segment href={locationHref(null)} active={locationId === null}>
            All locations
          </Segment>
          {locations.map((l) => (
            <Segment key={l.id} href={locationHref(l.id)} active={locationId === l.id}>
              {l.name}
            </Segment>
          ))}
        </nav>
      ) : null}
    </>
  )
}
