import type { BoardDoc } from "@/contract/board-doc";
import { validateBoardDoc, type ValidationResult } from "@/contract/validate";

/** The format version this build reads and writes. Typed from the generated BoardDoc, so a schema bump fails to compile here. */
export const CURRENT_SCHEMA_VERSION: BoardDoc["schema_version"] = "0.1.0";

/** One step from an older format to the next. `migrate` gets the whole document and returns the upgraded one. */
export interface BoardMigration {
  from: string;
  to: string;
  migrate: (doc: Record<string, unknown>) => Record<string, unknown>;
}

/**
 * Steps from older formats, in any order. Empty today: 0.1.0 is the current format, so reading it is the identity.
 * When the schema moves to 0.2.0, add `{ from: "0.1.0", to: "0.2.0", migrate }` here and bump
 * `CURRENT_SCHEMA_VERSION`; every board saved or exported by an older build then upgrades on the way in.
 */
export const BOARD_MIGRATIONS: readonly BoardMigration[] = [];

export type MigrationResult =
  { ok: true; doc: Record<string, unknown>; migratedFrom: string | null } | { ok: false; error: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Builds `migrateBoardDoc` for a version and a migration table. Exported so tests can prove the mechanism. */
export function createBoardMigrator(current: string, migrations: readonly BoardMigration[]) {
  return function migrate(raw: unknown): MigrationResult {
    if (!isRecord(raw)) return { ok: false, error: "This is not a board: expected a JSON object." };
    const version = raw.schema_version;
    if (typeof version !== "string") {
      return { ok: false, error: 'This is not a Motif Scout board: it has no "schema_version".' };
    }

    let doc = raw;
    let at = version;
    const seen = new Set<string>();
    while (at !== current) {
      const step = migrations.find((m) => m.from === at);
      if (!step || seen.has(at)) {
        return {
          ok: false,
          error: `This board uses format version "${version}", which this version of Motif Scout cannot open (it reads "${current}"). Update the app, or export the board again from the app that made it.`,
        };
      }
      seen.add(at);
      doc = { ...step.migrate(doc), schema_version: step.to };
      at = step.to;
    }
    return { ok: true, doc, migratedFrom: version === current ? null : version };
  };
}

/** Brings a parsed board of any supported version to the current one. Does not validate the result. */
export const migrateBoardDoc = createBoardMigrator(CURRENT_SCHEMA_VERSION, BOARD_MIGRATIONS);

/** Migrate, then validate against the schema: the one way a board enters the app from storage or a file. */
export function loadBoardDoc(raw: unknown): ValidationResult<BoardDoc> {
  const migrated = migrateBoardDoc(raw);
  if (!migrated.ok) return { ok: false, errors: [migrated.error] };
  return validateBoardDoc(migrated.doc);
}
