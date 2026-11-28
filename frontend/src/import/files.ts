/** True when the file name ends with one of the extensions (lower case, with the dot), ignoring case. */
export function hasExtension(file: Pick<File, "name">, extensions: readonly string[]): boolean {
  const name = file.name.toLowerCase();
  return extensions.some((extension) => name.endsWith(extension));
}

/** "850 KB", "6.8 MB", "50 MB": base 10, at most one decimal and none when it would be ".0". For sizes shown to people. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "unknown size";
  const trim = (value: number, digits: number) => String(Number(value.toFixed(digits)));
  if (bytes < 1000) return `${Math.round(bytes)} B`;
  if (bytes < 1_000_000) return `${bytes < 10_000 ? trim(bytes / 1000, 1) : Math.round(bytes / 1000)} KB`;
  if (bytes < 1_000_000_000) return `${trim(bytes / 1_000_000, bytes < 100_000_000 ? 1 : 0)} MB`;
  return `${trim(bytes / 1_000_000_000, 1)} GB`;
}
