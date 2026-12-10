const zone = /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;

/** Reads a time from the service. Like the service, it treats a time without a zone as UTC. */
export function apiDate(value: string) {
  return new Date(value.includes("T") && !zone.test(value) ? `${value}Z` : value);
}
