import { beforeEach, describe, expect, it } from "vitest";
import matchSample from "@fixtures/match-timeline.sample.json";
import type { MatchTimeline } from "@/contract/match-timeline";
import { validateBoardDoc } from "@/contract/validate";
import boardSchema from "@schemas/board-doc.schema.json";
import { useAppStore } from "@/store";
import { serializeBoard } from "./boardFile";
import { sampleBoard } from "./testSupport";

const match = matchSample as unknown as MatchTimeline;

/** Every path in a JSON value where `key` appears as an object key. */
function pathsOfKey(value: unknown, key: string, path = ""): string[] {
  if (Array.isArray(value))
    return value.flatMap((entry, index) => pathsOfKey(entry, key, `${path}[${index}]`));
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([name, child]) => [
    ...(name === key ? [`${path}.${name}`] : []),
    ...pathsOfKey(child, key, `${path}.${name}`),
  ]);
}

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
});

describe("a board file holds annotations only", () => {
  // A match is loaded and the board points at it, which is the situation where match data could leak into an export.
  const exported = () => {
    useAppStore.getState().setMatch(match);
    useAppStore.getState().replaceBoard({
      ...sampleBoard(),
      match_ref: { match_id: match.match.id, source_kind: "synthetic" },
    });
    return serializeBoard(useAppStore.getState().board!);
  };

  it("validates against the BoardDoc schema", () => {
    const doc: unknown = JSON.parse(exported());
    expect(validateBoardDoc(doc)).toEqual({ ok: true, value: doc });
  });

  it("has no rounds, tracks, events or t_ms arrays anywhere", () => {
    const doc: unknown = JSON.parse(exported());
    for (const key of ["rounds", "tracks", "events", "teams", "players"])
      expect(pathsOfKey(doc, key)).toEqual([]);
    // Defence in depth: the fixture's round and event shapes do not appear either.
    for (const key of ["score_after", "sample_rate_hz", "attacking_team_id", "end_reason"]) {
      expect(pathsOfKey(doc, key)).toEqual([]);
    }
  });

  it("allows t_ms only as the single number a pin carries, and nowhere else", () => {
    const doc = JSON.parse(exported()) as { items: { pin: { t_ms: unknown } | null }[] };
    const found = pathsOfKey(doc, "t_ms");
    expect(found.length).toBeGreaterThan(0); // the sample has pinned items, so this proves the check can see them
    const pinned = doc.items.flatMap((item, index) => (item.pin ? [`.items[${index}].pin.t_ms`] : []));
    expect(found.sort()).toEqual(pinned.sort());
    for (const item of doc.items) if (item.pin) expect(Number.isInteger(item.pin.t_ms)).toBe(true);
  });

  it("refers to the match by id only", () => {
    const text = exported();
    expect(JSON.parse(text)).toMatchObject({
      match_ref: { match_id: match.match.id, source_kind: "synthetic" },
    });
    // The match's own text (team and player names) is nowhere in the file.
    for (const name of [
      ...match.teams.map((team) => team.name),
      ...match.players.map((player) => player.name),
    ]) {
      expect(text).not.toContain(name);
    }
    expect(text.split(match.match.id)).toHaveLength(2); // exactly once, in match_ref
  });

  it("is small: bounded by the board's own items, not by the match", () => {
    expect(exported().length).toBeLessThan(JSON.stringify(sampleBoard()).length * 3);
  });

  it("is guaranteed by the schema, which forbids extra properties at every level", () => {
    const collect = (node: unknown): boolean[] => {
      if (typeof node !== "object" || node === null) return [];
      const record = node as Record<string, unknown>;
      const own =
        record.type === "object" && "properties" in record ? [record.additionalProperties === false] : [];
      return [...own, ...Object.values(record).flatMap(collect)];
    };
    const flags = collect(boardSchema);
    expect(flags.length).toBeGreaterThan(5);
    expect(flags.every(Boolean)).toBe(true);
  });
});
