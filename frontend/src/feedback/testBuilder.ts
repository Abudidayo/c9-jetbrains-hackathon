import { expect } from "vitest";
import type { Event, MatchTimeline, Player, Point, Round } from "@/contract/match-timeline";
import { analyzeMatch } from "./analyzeMatch";
import { MIN_ELIGIBLE_ROUNDS, MIN_OBSERVED_ROUNDS } from "./constants";
import type { AnalyzeOptions, FeedbackReport } from "./types";

/**
 * Test helpers: a tiny builder for hand-made matches and the honesty checks every test report goes through.
 * Teams and players are obviously fictional. Nothing here is real or GRID-derived data.
 */

export const RED = "team_red";
export const BLUE = "team_blue";

// player id -> [agent, ability names the tests cast]
const ROSTER: { id: string; team: string; agent: string }[] = [
  { id: "red1", team: RED, agent: "Omen" },
  { id: "red2", team: RED, agent: "KAY/O" },
  { id: "red3", team: RED, agent: "Jett" },
  { id: "red4", team: RED, agent: "Sova" },
  { id: "red5", team: RED, agent: "Killjoy" },
  { id: "blue1", team: BLUE, agent: "Viper" },
  { id: "blue2", team: BLUE, agent: "Raze" },
  { id: "blue3", team: BLUE, agent: "Skye" },
  { id: "blue4", team: BLUE, agent: "Cypher" },
  { id: "blue5", team: BLUE, agent: "Fade" },
];

export function players(): Player[] {
  return ROSTER.map((p) => ({
    id: p.id,
    team_id: p.team,
    name: `${p.id}-name`,
    agent: { id: null, name: p.agent },
  }));
}

let nextSpot = 0;
/** A fresh position far from every earlier one, so casts only share an area when a test says so. */
const freshSpot = (): Point => ({ x: 100_000 + 10_000 * nextSpot++, y: 100_000 });

/** Ability cast by a player. Pass `at: null` for a cast with no position in the source. */
export const cast = (
  t_ms: number,
  player_id: string,
  ability: string | null,
  at: Point | null = freshSpot(),
): Event => ({
  type: "ability_cast",
  t_ms,
  player_id,
  ability: { slot: "Ability1", name: ability },
  position: at,
  position_kind: "caster",
});

export const kill = (
  t_ms: number,
  killer: string | null,
  victim: string,
  victimAt: Point | null = { x: 0, y: 0 },
): Event => ({
  type: "kill",
  t_ms,
  player_id: killer,
  victim_id: victim,
  position: null,
  victim_position: victimAt,
});

export const plant = (t_ms: number, player_id: string, site: "A" | "B" | "C" | null): Event => ({
  type: "plant",
  t_ms,
  player_id,
  site,
  position: null,
});

export function round(
  number: number,
  attacker: string,
  events: Event[],
  winner: string | null = attacker,
): Round {
  return {
    number,
    attacking_team_id: attacker,
    winner_team_id: winner,
    end_reason: null,
    duration_ms: null,
    score_after: null,
    sample_rate_hz: null,
    tracks: [],
    events,
  };
}

export function buildMatch(
  rounds: Round[],
  extra: { mapId?: string | null; players?: Player[] } = {},
): MatchTimeline {
  return {
    schema_version: "0.1.0",
    synthetic: true,
    source: { kind: "synthetic", parser: null, parser_version: null, game_version: null, imported_at: null },
    match: {
      id: "test-match",
      map: { id: extra.mapId === undefined ? "map-test" : extra.mapId, name: "Testmap" },
      started_at: null,
      mode: null,
    },
    teams: [
      { id: RED, name: "Red Squad" },
      { id: BLUE, name: "Blue Squad" },
    ],
    players: (extra.players ?? players()) as MatchTimeline["players"],
    rounds,
    unavailable: [],
  };
}

/** Same opening for several rounds: red attacks with the given events each time. */
export const repeatRounds = (count: number, events: (n: number) => Event[], from = 1): Round[] =>
  Array.from({ length: count }, (_, i) => round(from + i, RED, events(from + i)));

// ---------------------------------------------------------------------------------------------------------------
// Honesty checks

/** Words and ideas generated text must never contain. Matched on whole words, case-insensitively. */
export const BANNED_WORDS: RegExp[] = [
  /\bvalidat\w*/i,
  /\bteam[- ]specific\b/i,
  /\brobust\w*/i,
  /\bpromising\b/i,
  /\btenden\w*/i,
  /\balways\b/i,
  /\bpredictab\w*/i,
  /\bsignifican\w*/i,
  /\busually\b/i,
  /\btypical\w*/i,
  /\bhabit\w*/i,
  /\bcaus\w*/i,
  /\bbecause\b/i,
  /\bled to\b/i,
  /\bresult(s|ed|ing)? in\b/i,
  /\bwin rates?\b/i,
  /\bwins? when\b/i,
  /\bplaced at\b/i,
  /\bland(s|ed|ing)?\b/i,
];

/** Every string the report contains: sentences, labels, reasons, ids, detail values. */
export function allStrings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(allStrings);
  if (value && typeof value === "object") return Object.values(value).flatMap(allStrings);
  return [];
}

export function expectNoBannedWords(report: FeedbackReport): void {
  for (const text of allStrings(report)) {
    for (const banned of BANNED_WORDS) expect(text, `banned wording ${String(banned)}`).not.toMatch(banned);
  }
}

/** Structural promises of the output shape. */
export function expectWellFormed(report: FeedbackReport): void {
  const ids = new Set<string>();
  for (const o of report.observations) {
    expect(ids.has(o.id), `duplicate id ${o.id}`).toBe(false);
    ids.add(o.id);
    expect(o.unit).toBe("rounds");
    expect(o.k).toBeGreaterThanOrEqual(MIN_OBSERVED_ROUNDS);
    expect(o.n).toBeGreaterThanOrEqual(MIN_ELIGIBLE_ROUNDS);
    expect(o.k).toBeLessThanOrEqual(o.n);
    expect(o.rounds).toHaveLength(o.k);
    expect(o.sentence).toContain(`${o.k} of ${o.n} ${o.side}`);
    expect(o.sentence.endsWith(".")).toBe(true);
    expect(o.sentence.match(/[.!?]/g)).toHaveLength(1); // one sentence
    for (const r of o.rounds) expect(r.moments.length).toBeGreaterThan(0);
    if (o.kind === "opening_cast_area") {
      expect(o.sentence).toContain("cast from");
      expect(o.detail.position_kind).toBe("caster");
    }
  }
  expect(report.observations.length === 0).toBe(report.empty_reason !== null);
  for (const s of report.skipped) expect(s.count).toBeGreaterThan(0);
}

/** Runs the analysis and checks the honesty rules on whatever it returns. All test reports go through here. */
export function analyze(match: MatchTimeline, options?: AnalyzeOptions): FeedbackReport {
  const report = analyzeMatch(match, options);
  expectNoBannedWords(report);
  expectWellFormed(report);
  return report;
}

export function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}
