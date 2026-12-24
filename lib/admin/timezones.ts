/** Timezones offered for a location. Values are IANA names the database accepts. */
export const US_TIMEZONES = [
  { value: "America/New_York", label: "Eastern" },
  { value: "America/Chicago", label: "Central" },
  { value: "America/Denver", label: "Mountain" },
  { value: "America/Phoenix", label: "Arizona (no daylight saving)" },
  { value: "America/Los_Angeles", label: "Pacific" },
  { value: "America/Anchorage", label: "Alaska" },
  { value: "Pacific/Honolulu", label: "Hawaii" },
] as const

export const DEFAULT_TIMEZONE = "America/New_York"

export function timezoneLabel(value: string) {
  return US_TIMEZONES.find((t) => t.value === value)?.label ?? value
}
