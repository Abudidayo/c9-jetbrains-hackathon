import { describe, expect, it } from "vitest";
import { boardFileName, imageFileName, sanitizeFileName } from "./fileName";

describe("sanitizeFileName", () => {
  it("keeps ordinary names, including spaces and non-Latin letters", () => {
    expect(sanitizeFileName("A execute notes")).toBe("A execute notes");
    expect(sanitizeFileName("Ascent: Brimstone / Viper")).toBe("Ascent- Brimstone - Viper");
    expect(sanitizeFileName("Séance 日本語")).toBe("Séance 日本語");
  });

  it("removes separators, control characters and reserved characters", () => {
    expect(sanitizeFileName('a\\b/c:d*e?f"g<h>i|j')).toBe("a-b-c-d-e-f-g-h-i-j");
    expect(sanitizeFileName("tab\there\nnewline")).toBe("tab-here-newline");
    expect(sanitizeFileName("../../etc/passwd")).toBe("etc-passwd");
  });

  it("trims leading and trailing dots, dashes and spaces", () => {
    expect(sanitizeFileName("  ..name..  ")).toBe("name");
  });

  it("falls back for names with nothing usable", () => {
    expect(sanitizeFileName("")).toBe("board");
    expect(sanitizeFileName("///")).toBe("board");
    expect(sanitizeFileName("...", "map")).toBe("map");
  });

  it("limits the length", () => {
    expect(sanitizeFileName("x".repeat(500))).toHaveLength(80);
  });

  it("avoids Windows reserved device names", () => {
    expect(sanitizeFileName("CON")).toBe("_CON");
    expect(sanitizeFileName("nul.txt")).toBe("_nul.txt");
    expect(sanitizeFileName("console")).toBe("console");
  });
});

describe("file names", () => {
  it("names the board file after the board", () => {
    expect(boardFileName("Sample: A execute notes")).toBe("Sample- A execute notes.motifboard.json");
    expect(boardFileName("")).toBe("board.motifboard.json");
  });

  it("names the image after the board and the map", () => {
    expect(imageFileName("A execute", "Ascent")).toBe("A execute-Ascent.png");
    expect(imageFileName("a/b", "")).toBe("a-b-map.png");
  });
});
