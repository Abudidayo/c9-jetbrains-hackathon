import { describe, expect, it } from "vitest";
import { findImporter } from "./registry";
import { fileOf } from "./testSupport";
import { ImportError } from "./types";
import importer from "./vrf.importer";

describe(".vrf placeholder importer", () => {
  const replay = fileOf("not really a replay", "round.vrf", "application/octet-stream");

  it("recognises .vrf files, ignoring case", () => {
    expect(importer.accepts(replay)).toBe(true);
    expect(importer.accepts(fileOf("", "ROUND.VRF", ""))).toBe(true);
    expect(importer.accepts(fileOf("", "round.json", "application/json"))).toBe(false);
    expect(findImporter(replay)).toBe(importer);
  });

  it("says plainly that replays are not supported yet, without reading the file", async () => {
    const progress: unknown[] = [];
    const error: unknown = await importer
      .import(replay, (p) => progress.push(p), new AbortController().signal)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ImportError);
    expect((error as ImportError).code).toBe("unsupported_file");
    expect((error as ImportError).message).toBe("Replay files (.vrf) are not supported yet in this build.");
    expect(progress).toEqual([]);
  });
});
