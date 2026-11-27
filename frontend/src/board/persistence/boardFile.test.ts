import { describe, expect, it } from "vitest";
import { MAX_IMPORT_BYTES, checkBoardFile, parseBoardText, serializeBoard } from "./boardFile";
import { containing, sampleBoard } from "./testSupport";

describe("serializeBoard", () => {
  it("writes exactly the BoardDoc as indented JSON with a trailing newline", () => {
    const board = sampleBoard();
    const text = serializeBoard(board);
    expect(text.endsWith("}\n")).toBe(true);
    expect(JSON.parse(text)).toEqual(board);
  });
});

describe("checkBoardFile", () => {
  it("accepts a normal json file", () => {
    expect(checkBoardFile({ name: "x.motifboard.json", size: 2000 })).toBeNull();
    expect(checkBoardFile({ name: "UPPER.JSON", size: 2000 })).toBeNull();
  });

  it("rejects other extensions and huge files with a clear message", () => {
    expect(checkBoardFile({ name: "photo.png", size: 10 })).toContain('"photo.png" is not a .json file');
    expect(checkBoardFile({ name: "big.json", size: MAX_IMPORT_BYTES + 1 })).toMatch(
      /is 5\.1 MB, over the 5\.0 MB limit/,
    );
    expect(checkBoardFile({ name: "big.json", size: 40 * 1024 * 1024 })).toContain("40.0 MB");
  });
});

describe("parseBoardText", () => {
  it("returns the board for a valid file, with or without a byte order mark", () => {
    const text = JSON.stringify(sampleBoard());
    expect(parseBoardText(text)).toEqual({ ok: true, board: sampleBoard() });
    expect(parseBoardText(`${String.fromCharCode(0xfeff)}${text}`).ok).toBe(true);
  });

  it("rejects text that is not JSON", () => {
    expect(parseBoardText("hello")).toEqual({
      ok: false,
      title: "This file is not valid JSON.",
      details: [],
    });
    expect(parseBoardText("")).toMatchObject({ ok: false });
    expect(parseBoardText('{"a":')).toMatchObject({ ok: false });
  });

  it("rejects JSON that is not a board", () => {
    expect(parseBoardText("[1,2]")).toMatchObject({
      ok: false,
      title: containing("expected a JSON object"),
    });
    expect(parseBoardText("{}")).toMatchObject({
      ok: false,
      title: containing("schema_version"),
    });
  });

  it("rejects an unknown or newer format version", () => {
    const result = parseBoardText(JSON.stringify({ ...sampleBoard(), schema_version: "2.0.0" }));
    expect(result).toMatchObject({ ok: false, title: containing('"2.0.0"') });
  });

  it("lists the first few readable schema errors and counts the rest", () => {
    const broken = sampleBoard() as unknown as Record<string, unknown>;
    broken.orientation = "sideways";
    broken.name = 42;
    broken.extra = true;
    delete broken.created_at;
    broken.items = [{ kind: "note" }, { kind: "token" }, { kind: "drawing" }];
    const result = parseBoardText(JSON.stringify(broken));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.title).toBe("This file is not a valid board.");
    expect(result.details.length).toBeLessThanOrEqual(6);
    expect(result.details.slice(0, 5).every((line) => !line.startsWith("..."))).toBe(true);
    expect(result.details.at(-1)).toMatch(/^\.\.\. and \d+ more$/);
    expect(result.details.join("\n")).toMatch(/unknown field|missing required|must be/);
  });

  it("rejects extra properties such as match data", () => {
    const withMatch = { ...sampleBoard(), rounds: [] };
    const result = parseBoardText(JSON.stringify(withMatch));
    expect(result).toMatchObject({ ok: false, details: ['(document): unknown field "rounds"'] });
  });
});
