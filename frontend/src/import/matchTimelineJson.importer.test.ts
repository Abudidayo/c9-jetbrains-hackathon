import { describe, expect, it, vi } from "vitest";
import importer, {
  MAX_MATCH_JSON_BYTES,
  MAX_SHOWN_ERRORS,
  parseMatchTimelineText,
} from "./matchTimelineJson.importer";
import { fileOf, fileWithSize, makeMatch, matchFile, sampleMatch } from "./testSupport";
import { ImportError, type ImportProgress } from "./types";

const run = (file: File, signal: AbortSignal = new AbortController().signal) => {
  const progress: ImportProgress[] = [];
  return { progress, result: importer.import(file, (p) => progress.push(p), signal) };
};

const failure = async (promise: Promise<unknown>): Promise<ImportError> => {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ImportError);
    return error as ImportError;
  }
  throw new Error("expected the import to fail");
};

describe("MatchTimeline JSON importer", () => {
  it("accepts .json files and application/json, and nothing else", () => {
    expect(importer.accepts(fileOf("", "a.json", ""))).toBe(true);
    expect(importer.accepts(fileOf("", "A.JSON", ""))).toBe(true);
    expect(importer.accepts(fileOf("", "export", "application/json"))).toBe(true);
    expect(importer.accepts(fileOf("", "a.vrf", ""))).toBe(false);
    expect(importer.accepts(fileOf("", "a.txt", "text/plain"))).toBe(false);
  });

  it("reads the synthetic sample (synthetic stays true, it is useful for demos) and reports stages", async () => {
    const { progress, result } = run(matchFile(sampleMatch(), "sample.json"));
    const match = await result;
    expect(match.synthetic).toBe(true);
    expect(match.match.id).toBe("synthetic-ascent-001");
    expect(match.rounds).toHaveLength(3);
    expect(progress.map((p) => p.stage)).toEqual([
      "Reading the file",
      "Parsing the file",
      "Checking the match format",
      "Done",
    ]);
    expect(progress.at(-1)?.fraction).toBe(1);
  });

  it("reads a match that is not synthetic", async () => {
    const match = await run(matchFile(makeMatch({ id: "m-2" }))).result;
    expect(match.synthetic).toBe(false);
    expect(match.match.id).toBe("m-2");
  });

  it("refuses a file over the size limit before reading it", async () => {
    const file = fileWithSize(MAX_MATCH_JSON_BYTES + 1, "huge.json");
    const text = vi.spyOn(file, "text");
    const error = await failure(run(file).result);
    expect(error.code).toBe("too_large");
    expect(error.message).toContain('"huge.json"');
    expect(error.message).toContain("just over the 50 MB limit");
    expect(text).not.toHaveBeenCalled();
  });

  it("accepts a file exactly at the limit", async () => {
    const error = await failure(run(fileWithSize(MAX_MATCH_JSON_BYTES)).result);
    expect(error.code).toBe("invalid_format"); // it was read ("{}"), just not a match
  });

  it("says a file is not JSON", async () => {
    const error = await failure(run(fileOf("this is not json", "notes.json")).result);
    expect(error.code).toBe("not_json");
    expect(error.message).toMatch(/not valid JSON/);
    expect(error.details.length).toBeGreaterThan(0);
  });

  it("lists the first readable schema errors of a document that is not a match", async () => {
    const bad = makeMatch() as unknown as Record<string, unknown>;
    delete bad.teams;
    bad.synthetic = "yes";
    bad.surprise = true;
    const error = await failure(run(matchFile(bad)).result);
    expect(error.code).toBe("invalid_format");
    expect(error.details.some((line) => line.includes('missing required field "teams"'))).toBe(true);
    expect(error.details.some((line) => line.includes("synthetic"))).toBe(true);
    expect(error.details.some((line) => line.includes('unknown field "surprise"'))).toBe(true);
  });

  it("shows at most five errors and counts the rest", async () => {
    const bad = makeMatch();
    for (const player of bad.players) player.id = "";
    const error = await failure(run(matchFile(bad)).result);
    expect(error.details).toHaveLength(MAX_SHOWN_ERRORS + 1);
    expect(error.details.at(-1)).toMatch(/^\.\.\. and \d+ more/);
  });

  it("names the schema version when it is not the one this build reads", async () => {
    const error = await failure(run(matchFile({ ...makeMatch(), schema_version: "9.9.9" })).result);
    expect(error.code).toBe("invalid_format");
    expect(error.message).toContain("schema version 9.9.9");
    expect(error.message).toContain("0.1.0");
  });

  it("refuses a valid match with no rounds", async () => {
    const empty = { ...makeMatch(), rounds: [] };
    const error = await failure(run(matchFile(empty)).result);
    expect(error.code).toBe("invalid_format");
    expect(error.message).toMatch(/no rounds/);
  });

  it("refuses a document that is not an object", async () => {
    const error = await failure(run(fileOf("[1, 2]", "list.json")).result);
    expect(error.code).toBe("invalid_format");
  });

  it("stops with `cancelled` when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const error = await failure(run(matchFile(), controller.signal).result);
    expect(error.code).toBe("cancelled");
  });

  it("stops with `cancelled` when the signal aborts between stages", async () => {
    const controller = new AbortController();
    const progress: ImportProgress[] = [];
    const result = importer.import(
      matchFile(),
      (p) => {
        progress.push(p);
        if (p.stage === "Parsing the file") controller.abort();
      },
      controller.signal,
    );
    expect((await failure(result)).code).toBe("cancelled");
    expect(progress.map((p) => p.stage)).toEqual(["Reading the file", "Parsing the file"]);
  });

  it("reports a file that cannot be read as `corrupt`", async () => {
    const file = matchFile();
    vi.spyOn(file, "text").mockRejectedValue(new DOMException("gone", "NotFoundError"));
    const error = await failure(run(file).result);
    expect(error.code).toBe("corrupt");
    expect(error.message).toContain("could not be read");
  });

  it("parseMatchTimelineText gives the same answers without a File", () => {
    expect(parseMatchTimelineText(JSON.stringify(makeMatch())).match.id).toBe("imported-001");
    expect(() => parseMatchTimelineText("nope")).toThrow(ImportError);
  });
});
