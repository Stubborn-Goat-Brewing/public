"use client"

import { useMemo, useState } from "react"
import { Download, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { CellValue, ReportColumn } from "@/lib/inventory/reports"

const PAGE = 200

function display(value: CellValue, kind: ReportColumn["kind"]) {
  if (value === null || value === "") return "—"
  if (kind === "money" && typeof value === "number") {
    return value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: Math.abs(value) < 1 ? 4 : 2 })
  }
  if (kind === "percent" && typeof value === "number") return `${value > 0 ? "+" : ""}${value}%`
  if (kind === "number" && typeof value === "number") return value.toLocaleString("en-US", { maximumFractionDigits: 2 })
  if (kind === "date" && typeof value === "string") {
    const date = value.length <= 10 ? new Date(`${value}T12:00:00`) : new Date(value)
    return Number.isNaN(date.getTime())
      ? value
      : date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" })
  }
  return String(value)
}

/** Quotes a CSV cell, and neutralizes text that a spreadsheet would run as a formula. */
function csvCell(value: CellValue) {
  if (value === null) return ""
  let text = String(value)
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export function ReportTable({
  title,
  filename,
  columns,
  rows,
  summary,
}: {
  title: string
  filename: string
  columns: ReportColumn[]
  rows: Record<string, CellValue>[]
  summary?: { label: string; value: string }[]
}) {
  const [query, setQuery] = useState("")
  const [limit, setLimit] = useState(PAGE)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return rows
    return rows.filter((r) => columns.some((c) => String(r[c.key] ?? "").toLowerCase().includes(q)))
  }, [rows, columns, query])

  function download() {
    const lines = [columns.map((c) => csvCell(c.label)).join(",")]
    for (const r of filtered) lines.push(columns.map((c) => csvCell(r[c.key] ?? null)).join(","))
    const blob = new Blob([`\uFEFF${lines.join("\r\n")}\r\n`], { type: "text/csv;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = filename
    a.click()
    URL.revokeObjectURL(url)
  }

  const numeric = (c: ReportColumn) => c.kind === "number" || c.kind === "money" || c.kind === "percent"

  return (
    <section aria-label={title} className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setLimit(PAGE)
            }}
            placeholder="Filter rows"
            aria-label="Filter rows"
            className="pl-9"
          />
        </div>
        <div className="flex items-center gap-3">
          <p className="text-sm tabular-nums text-muted-foreground" aria-live="polite">
            {filtered.length === rows.length ? `${rows.length} rows` : `${filtered.length} of ${rows.length} rows`}
          </p>
          <Button variant="outline" size="sm" onClick={download} disabled={filtered.length === 0}>
            <Download className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Download CSV
          </Button>
        </div>
      </div>

      {summary?.length ? (
        <dl className="flex flex-wrap gap-x-8 gap-y-2 rounded-lg border border-border bg-card px-4 py-3">
          {summary.map((s) => (
            <div key={s.label} className="flex flex-col">
              <dt className="text-xs text-muted-foreground">{s.label}</dt>
              <dd className="text-base font-semibold tabular-nums text-card-foreground">{s.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {filtered.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          {rows.length === 0 ? "Nothing to report." : "No rows match that filter."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                {columns.map((c) => (
                  <TableHead key={c.key} className={numeric(c) ? "text-right" : undefined}>
                    {c.label}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.slice(0, limit).map((r, i) => (
                <TableRow key={i}>
                  {columns.map((c) => (
                    <TableCell
                      key={c.key}
                      className={
                        numeric(c)
                          ? "whitespace-nowrap text-right tabular-nums"
                          : c.kind === "date"
                            ? "whitespace-nowrap"
                            : undefined
                      }
                    >
                      {display(r[c.key] ?? null, c.kind)}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {filtered.length > limit ? (
        <Button variant="ghost" className="self-center" onClick={() => setLimit((l) => l + PAGE)}>
          Show more ({filtered.length - limit} left)
        </Button>
      ) : null}
    </section>
  )
}
