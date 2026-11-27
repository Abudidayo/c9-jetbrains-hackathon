import type { Event, MatchTimeline, Round, Track } from "@/contract/match-timeline";

/** Tiny deterministic generator (mulberry32), so the performance test is repeatable. */
export function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface BuildOptions {
  rounds: number;
  players?: number;
  hz?: number;
  durationMs?: number;
}

/** A fictional match built in code: team_x vs team_y, players "p_x1".."p_y5", random walks. No real data. */
export function buildMatch({
  rounds,
  players = 10,
  hz = 16,
  durationMs = 100_000,
}: BuildOptions): MatchTimeline {
  const random = rng(42);
  const perTeam = Math.ceil(players / 2);
  const roster = Array.from({ length: players }, (_, i) => ({
    id: `p_${i < perTeam ? "x" : "y"}${(i % perTeam) + 1}`,
    team_id: i < perTeam ? "team_x" : "team_y",
    name: `Fictional ${i + 1}`,
    agent: null,
  }));
  const interval = 1000 / hz;
  const out: Round[] = Array.from({ length: rounds }, (_, r) => {
    const tracks: Track[] = roster.map((p) => {
      const n = Math.floor(durationMs / interval);
      const t_ms: number[] = [];
      const x: number[] = [];
      const y: number[] = [];
      let px = random() * 8000 - 4000;
      let py = random() * -8000;
      for (let i = 0; i < n; i++) {
        t_ms.push(Math.round(i * interval));
        px += random() * 40 - 20;
        py += random() * 40 - 20;
        x.push(px);
        y.push(py);
      }
      return { player_id: p.id, t_ms, x, y };
    });
    const events: Event[] = [];
    for (let i = 0; i < 40; i++) {
      const caster = roster[Math.floor(random() * roster.length)]!;
      events.push({
        type: "ability_cast",
        t_ms: Math.floor(random() * durationMs),
        player_id: caster.id,
        ability: { slot: "Ability1", name: "Test ability" },
        position: { x: 0, y: 0 },
        position_kind: "caster",
      });
    }
    events.sort((a, b) => a.t_ms - b.t_ms);
    return {
      number: r + 1,
      attacking_team_id: r < rounds / 2 ? "team_x" : "team_y",
      winner_team_id: "team_x",
      end_reason: "elimination",
      duration_ms: durationMs,
      score_after: null,
      sample_rate_hz: hz,
      tracks,
      events,
    };
  });
  return {
    schema_version: "0.1.0",
    synthetic: true,
    source: { kind: "synthetic", parser: null, parser_version: null, game_version: null, imported_at: null },
    match: { id: "test-match", map: { id: null, name: "Ascent" }, started_at: null, mode: null },
    teams: [
      { id: "team_x", name: "Team X" },
      { id: "team_y", name: "Team Y" },
    ],
    players: roster as unknown as MatchTimeline["players"],
    rounds: out,
    unavailable: [],
  };
}

/** A one-round match around hand-written tracks and events, for the engine rules. */
export function matchWith(round: Partial<Round>, extraPlayers = 2): MatchTimeline {
  const base = buildMatch({ rounds: 1, players: extraPlayers, hz: 2, durationMs: 1000 });
  return {
    ...base,
    rounds: [
      {
        ...base.rounds[0]!,
        tracks: [],
        events: [],
        sample_rate_hz: 2,
        duration_ms: 20_000,
        ...round,
      },
    ],
  };
}

export const track = (player_id: string, samples: [number, number, number][]): Track => ({
  player_id,
  t_ms: samples.map((s) => s[0]),
  x: samples.map((s) => s[1]),
  y: samples.map((s) => s[2]),
});
