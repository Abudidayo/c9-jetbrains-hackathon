import { afterEach, describe, expect, it } from "vitest";
import {
  acceptAttribute,
  acceptedExtensions,
  findImporter,
  listImporters,
  registerImporter,
  unsupportedFileError,
} from "./registry";
import { fileOf, matchFile } from "./testSupport";
import { ImportError, type MatchImporter } from "./types";

const fake = (id: string, extension: string, label = id): MatchImporter => ({
  id,
  label,
  extensions: [extension],
  accepts: (file) => file.name.endsWith(extension),
  import: () => Promise.reject(new ImportError("unknown", "not used")),
});

describe("importer registry", () => {
  const undo: (() => void)[] = [];
  afterEach(() => {
    while (undo.length > 0) undo.pop()?.();
  });

  it("discovers the *.importer.ts files: MatchTimeline JSON and the .vrf placeholder", () => {
    expect(listImporters().map((importer) => importer.id)).toEqual(["match-timeline-json", "vrf"]);
    expect(acceptedExtensions()).toEqual([".json", ".vrf"]);
    expect(acceptAttribute()).toBe(".json,.vrf,application/json");
  });

  it("routes a file to the importer that accepts it, by name only", () => {
    expect(findImporter(matchFile())?.id).toBe("match-timeline-json");
    expect(findImporter(fileOf("", "Replay.VRF", ""))?.id).toBe("vrf");
    expect(findImporter(fileOf("", "notes.txt", "text/plain"))).toBeUndefined();
    expect(findImporter(fileOf("", "match", "application/json"))?.id).toBe("match-timeline-json");
  });

  it("registers more importers, replaces one with the same id and can remove it again", () => {
    undo.push(registerImporter(fake("csv", ".csv")));
    expect(findImporter(fileOf("", "a.csv", "text/csv"))?.id).toBe("csv");
    expect(acceptedExtensions()).toContain(".csv");

    const replacement = fake("csv", ".csv", "Replacement");
    undo.push(registerImporter(replacement));
    expect(listImporters().filter((importer) => importer.id === "csv")).toEqual([replacement]);

    const remove = registerImporter(fake("tmp", ".tmp"));
    remove();
    expect(findImporter(fileOf("", "a.tmp", ""))).toBeUndefined();
  });

  it("an unregister function of a replaced importer leaves its replacement in place", () => {
    const first = registerImporter(fake("same", ".same", "First"));
    undo.push(registerImporter(fake("same", ".same", "Second")));
    first();
    expect(listImporters().find((importer) => importer.id === "same")?.label).toBe("Second");
  });

  it("names the file and what is accepted when nothing takes it", () => {
    const error = unsupportedFileError(fileOf("", "notes.txt", "text/plain"));
    expect(error).toBeInstanceOf(ImportError);
    expect(error.code).toBe("unsupported_file");
    expect(error.message).toContain('"notes.txt"');
    expect(error.message).toContain(".json (MatchTimeline JSON)");
    expect(error.message).toContain(".vrf (Replay file, not supported yet in this build)");
  });
});
