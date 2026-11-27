import { describe, expect, it } from "vitest";
import {
  CURRENT_SCHEMA_VERSION,
  createBoardMigrator,
  loadBoardDoc,
  migrateBoardDoc,
  type BoardMigration,
} from "./migrations";
import { containing, sampleBoard } from "./testSupport";

describe("migrateBoardDoc", () => {
  it("passes the current version through unchanged", () => {
    const doc = sampleBoard();
    const result = migrateBoardDoc(doc);
    expect(result).toEqual({ ok: true, doc, migratedFrom: null });
    expect(doc.schema_version).toBe(CURRENT_SCHEMA_VERSION);
  });

  it("rejects what is not a board", () => {
    for (const raw of [null, 42, "text", [], undefined]) {
      expect(migrateBoardDoc(raw)).toMatchObject({
        ok: false,
        error: containing("expected a JSON object"),
      });
    }
    expect(migrateBoardDoc({ id: "x" })).toMatchObject({
      ok: false,
      error: containing("schema_version"),
    });
    expect(migrateBoardDoc({ schema_version: 1 })).toMatchObject({ ok: false });
  });

  it("rejects newer and unknown versions with a clear message", () => {
    for (const version of ["9.0.0", "0.0.1", "banana"]) {
      const result = migrateBoardDoc({ ...sampleBoard(), schema_version: version });
      expect(result).toMatchObject({ ok: false });
      if (!result.ok) {
        expect(result.error).toContain(`"${version}"`);
        expect(result.error).toContain("cannot open");
        expect(result.error).toContain("Update the app");
      }
    }
  });
});

describe("the migration mechanism", () => {
  // A fake history: 0.0.1 stored the board name as `title`; 0.0.2 renamed it to `name` and added match_ref.
  const steps: BoardMigration[] = [
    {
      from: "0.0.1",
      to: "0.0.2",
      migrate: ({ title, ...rest }) => ({ ...rest, name: title }),
    },
    {
      from: "0.0.2",
      to: "0.1.0",
      migrate: (doc) => ({ ...doc, match_ref: null }),
    },
  ];
  const migrate = createBoardMigrator("0.1.0", steps);

  it("runs the chain from an old version to the current one", () => {
    const { name, match_ref: _ignored, ...rest } = sampleBoard();
    const old = { ...rest, schema_version: "0.0.1", title: name };
    const result = migrate(old);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.migratedFrom).toBe("0.0.1");
    expect(result.doc).toMatchObject({ schema_version: "0.1.0", name, match_ref: null });
    expect(result.doc).not.toHaveProperty("title");
    expect(old.schema_version).toBe("0.0.1"); // the input is not mutated
  });

  it("starts the chain where the document is", () => {
    const result = migrate({ ...sampleBoard(), schema_version: "0.0.2", match_ref: undefined });
    expect(result).toMatchObject({ ok: true, migratedFrom: "0.0.2" });
  });

  it("rejects a version with no path to the current one", () => {
    expect(migrate({ schema_version: "0.0.3" })).toMatchObject({ ok: false });
  });

  it("does not loop on a cyclic table", () => {
    const cyclic = createBoardMigrator("1.0.0", [
      { from: "0.1.0", to: "0.2.0", migrate: (d) => d },
      { from: "0.2.0", to: "0.1.0", migrate: (d) => d },
    ]);
    expect(cyclic({ schema_version: "0.1.0" })).toMatchObject({ ok: false });
  });
});

describe("loadBoardDoc", () => {
  it("returns the validated board", () => {
    const result = loadBoardDoc(sampleBoard());
    expect(result.ok).toBe(true);
  });

  it("reports migration problems and schema problems as readable lines", () => {
    expect(loadBoardDoc({ schema_version: "9.9.9" })).toMatchObject({
      ok: false,
      errors: [containing("9.9.9")],
    });
    const result = loadBoardDoc({ ...sampleBoard(), orientation: "sideways" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join("\n")).toContain("orientation");
  });
});
