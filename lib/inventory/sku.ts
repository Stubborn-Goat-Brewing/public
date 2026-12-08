import type { BarCategory } from "./format"

export const CATEGORY_CODES: Record<BarCategory, string> = {
  Beer: "BR",
  Wine: "WN",
  Liquor: "LQ",
  "RTD Cocktail": "RT",
  "NA Beverage": "NA",
  Mixer: "MX",
  Other: "OT",
}

const VOWELS = /[AEIOU]/

function skeleton(word: string): string {
  let out = word[0]
  for (const ch of word.slice(1)) {
    if (VOWELS.test(ch) || ch === out[out.length - 1]) continue
    out += ch
  }
  return out
}

/** Builds a 4–6 character abbreviation by dropping vowels, e.g. "Run Wild" → "RNWLD". */
export function abbreviateProductName(name: string): string {
  const words = name
    .toUpperCase()
    .replace(/&/g, " ")
    .replace(/[^A-Z0-9 ]/g, "")
    .split(/\s+/)
    .filter(Boolean)
  if (words.length === 0) return ""
  const perWord = words.length <= 2 ? 3 : 2
  let abbr = words.map((w) => skeleton(w).slice(0, perWord)).join("").slice(0, 6)
  if (abbr.length < 4) {
    const letters = words.join("")
    for (const ch of letters) {
      if (abbr.length >= 4) break
      if (!abbr.includes(ch) || letters.length <= 4) abbr += ch
    }
    abbr = abbr.slice(0, Math.max(4, Math.min(6, abbr.length)))
  }
  return abbr
}

/** "[vendor code]-[category code]-[name abbreviation]", or "" until all parts are known. */
export function buildItemId(vendorCode: string | undefined, category: BarCategory | undefined, name: string): string {
  const abbr = abbreviateProductName(name)
  if (!vendorCode || !category || !abbr) return ""
  return `${vendorCode}-${CATEGORY_CODES[category]}-${abbr}`
}

/** Returns the base ID, or a numbered variant (last letter replaced) when it is already taken. */
export function uniqueItemId(base: string, taken: Set<string>): string | null {
  if (!taken.has(base)) return base
  const [vendor, category, abbr] = base.split("-")
  const stem = abbr.length >= 6 ? abbr.slice(0, 5) : abbr
  for (let i = 2; i <= 9; i++) {
    const candidate = `${vendor}-${category}-${stem}${i}`
    if (!taken.has(candidate)) return candidate
  }
  return null
}

/** Suggests a two-letter vendor code from its name, e.g. "Hidden Still Spirits" → "HS". */
export function suggestVendorCode(name: string): string {
  const words = name.toUpperCase().replace(/[^A-Z0-9 ]/g, " ").split(/\s+/).filter(Boolean)
  if (words.length === 0) return ""
  if (words.length === 1) return words[0].slice(0, 2)
  return `${words[0][0]}${words[1][0]}`
}
