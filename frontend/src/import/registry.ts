import { ImportError, type MatchImporter } from "./types";

/**
 * Importers register themselves by adding a file named `*.importer.ts` anywhere under `src/` with a default export of
 * type `MatchImporter` (the same pattern as `*.tool.tsx` and `*.layer.tsx`). The `.vrf` converter replaces the
 * `import` of `vrf.importer.ts` and nothing else changes.
 */
const modules = import.meta.glob<{ default: MatchImporter }>("/src/**/*.importer.ts", { eager: true });

const importers = new Map<string, MatchImporter>();

/** Adds an importer, or replaces the one with the same id. Returns a function that removes it again. */
export function registerImporter(importer: MatchImporter): () => void {
  importers.set(importer.id, importer);
  return () => {
    if (importers.get(importer.id) === importer) importers.delete(importer.id);
  };
}

for (const module of Object.values(modules)) registerImporter(module.default);

/** Every registered importer, in a stable order (by label, then id). */
export function listImporters(): MatchImporter[] {
  return [...importers.values()].sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
}

/** The importer that takes this file, or undefined. Names and types only: the file is not read. */
export function findImporter(file: File): MatchImporter | undefined {
  return listImporters().find((importer) => importer.accepts(file));
}

/** Every extension the registered importers accept, sorted and without duplicates (".json", ".vrf"). */
export function acceptedExtensions(): string[] {
  return [...new Set(listImporters().flatMap((importer) => importer.extensions))].sort();
}

/** The value for an `<input type="file" accept>`. */
export function acceptAttribute(): string {
  return [...acceptedExtensions(), "application/json"].join(",");
}

/** The error for a file no importer takes, naming what would have been accepted. */
export function unsupportedFileError(file: File): ImportError {
  const list = listImporters()
    .map(
      (importer) =>
        `${importer.extensions.join(", ")} (${importer.label}${importer.note ? `, ${importer.note}` : ""})`,
    )
    .join("; ");
  return new ImportError(
    "unsupported_file",
    `"${file.name}" is not a file type Motif Scout can import. Accepted: ${list}.`,
  );
}
