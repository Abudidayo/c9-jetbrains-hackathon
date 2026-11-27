import { describe, expect, it } from "vitest";
import boardSample from "@fixtures/board-doc.sample.json";
import matchSample from "@fixtures/match-timeline.sample.json";
import { validateBoardDoc, validateMatchTimeline } from "./validate";

// The fixtures are plain JSON; clone so a test can break its copy.
const clone = <T>(value: T): T => structuredClone(value);

/** The fixture marker `synthetic` is required by fixtures/synthetic/README.md but is not part of BoardDoc. */
function boardDoc(): Record<string, unknown> {
  const { synthetic: _synthetic, ...doc } = clone(boardSample) as Record<string, unknown>;
  return doc;
}

describe("validateMatchTimeline", () => {
  it("accepts the synthetic sample", () => {
    const result = validateMatchTimeline(matchSample);
    expect(result).toMatchObject({ ok: true });
  });

  it("names the field and the problem", () => {
    const doc = clone(matchSample) as Record<string, unknown>;
    delete doc.teams;
    doc.schema_version = "9.9.9";
    const result = validateMatchTimeline(doc);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain('(document): missing required field "teams"');
      expect(result.errors.some((e) => e.startsWith("schema_version:"))).toBe(true);
    }
  });

  it("reports a bad date-time (formats are on)", () => {
    const doc = clone(matchSample);
    doc.source.imported_at = "yesterday" as never;
    const result = validateMatchTimeline(doc);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors).toEqual(['source.imported_at: must match format "date-time"']);
  });

  it("points at the broken event, not at every union branch", () => {
    const doc = clone(matchSample);
    const round = doc.rounds[0];
    const eventIndex = round?.events.findIndex((e) => e.type === "kill") ?? -1;
    expect(eventIndex).toBeGreaterThanOrEqual(0);
    (round?.events[eventIndex] as Record<string, unknown>).t_ms = "soon";
    const result = validateMatchTimeline(doc);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual([`rounds[0].events[${eventIndex}].t_ms: must be integer`]);
    }
  });

  it("rejects things that are not documents", () => {
    for (const bad of [null, 42, "match", []]) {
      expect(validateMatchTimeline(bad).ok).toBe(false);
    }
  });

  it("caps the number of errors it lists", () => {
    const doc = clone(matchSample);
    for (const player of doc.players) (player as Record<string, unknown>).team_id = "";
    const result = validateMatchTimeline(doc);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.length).toBeLessThanOrEqual(11);
  });
});

describe("validateBoardDoc", () => {
  it("accepts the synthetic sample without its fixture marker", () => {
    expect(validateBoardDoc(boardDoc())).toMatchObject({ ok: true });
  });

  it("rejects an invalid drawing colour and a short point list", () => {
    const doc = boardDoc();
    const items = doc.items as Record<string, unknown>[];
    const drawing = items.find((i) => i.kind === "drawing");
    if (!drawing) throw new Error("sample has no drawing");
    drawing.color = "red";
    drawing.points = [1, 2];
    const result = validateBoardDoc(doc);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.includes(".color:"))).toBe(true);
      expect(result.errors.some((e) => e.includes(".points:"))).toBe(true);
    }
  });
});
