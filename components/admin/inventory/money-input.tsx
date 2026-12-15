"use client"

import { useState } from "react"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

type MoneyInputProps = Omit<React.ComponentProps<typeof Input>, "value" | "onChange" | "type"> & {
  value: string
  onValueChange: (value: string) => void
  /** Most decimal places to show; unit prices on invoices often carry up to 4. */
  maxDecimals?: 2 | 4
}

function parse(value: string): number | null {
  const cleaned = value.replace(/[$,\s]/g, "")
  if (cleaned === "") return null
  const n = Number(cleaned)
  return Number.isFinite(n) ? n : null
}

/** Rounds to the allowed precision while always keeping at least cents, e.g. 4.5 → "4.50", 1.23456 → "1.2346". */
function normalize(n: number, maxDecimals: 2 | 4): string {
  if (maxDecimals === 2) return n.toFixed(2)
  const rounded = Math.round(n * 10000) / 10000
  const decimals = (String(rounded).split(".")[1] ?? "").length
  return rounded.toFixed(Math.max(2, decimals))
}

/**
 * Shows a formatted dollar amount while idle and the raw number while editing,
 * so the stored value stays a plain number string for calculations.
 */
export function MoneyInput({ value, onValueChange, maxDecimals = 2, className, onFocus, onBlur, ...props }: MoneyInputProps) {
  const [focused, setFocused] = useState(false)
  const parsed = parse(value)
  const display =
    focused || parsed === null
      ? value
      : parsed.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: maxDecimals })

  return (
    <div className="relative">
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-sm text-muted-foreground"
      >
        $
      </span>
      <Input
        {...props}
        inputMode="decimal"
        className={cn("pl-6 text-right tabular-nums", className)}
        value={display}
        onFocus={(e) => {
          setFocused(true)
          onFocus?.(e)
        }}
        onBlur={(e) => {
          setFocused(false)
          const n = parse(e.target.value)
          if (n !== null) {
            const normalized = normalize(n, maxDecimals)
            if (normalized !== value) onValueChange(normalized)
          }
          onBlur?.(e)
        }}
        onChange={(e) => onValueChange(e.target.value.replace(/[$,\s]/g, ""))}
      />
    </div>
  )
}
