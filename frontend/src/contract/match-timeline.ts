/**
 * GENERATED FILE - DO NOT EDIT.
 * Source: contract/match-timeline.schema.json
 * Regenerate with `npm run gen:types` (from frontend/). CI fails if this file is stale.
 */

export type Id = string;
export type Event = AbilityCastEvent | KillEvent | PlantEvent | DefuseEvent;

/**
 * One played match in a source-independent shape. Every importer (replay file, GRID series, synthetic fixture) writes this; the board, playback and feedback read only this. Positions are game coordinates; the frontend converts them to map pixels. Times are milliseconds from the round's barrier drop.
 */
export interface MatchTimeline {
  schema_version: "0.1.0";
  /**
   * true only for hand-made fixtures. Importers always write false.
   */
  synthetic: boolean;
  source: Source;
  match: MatchInfo;
  /**
   * @minItems 2
   * @maxItems 2
   */
  teams: [Team, Team];
  /**
   * @minItems 1
   * @maxItems 10
   */
  players:
    | [Player]
    | [Player, Player]
    | [Player, Player, Player]
    | [Player, Player, Player, Player]
    | [Player, Player, Player, Player, Player]
    | [Player, Player, Player, Player, Player, Player]
    | [Player, Player, Player, Player, Player, Player, Player]
    | [Player, Player, Player, Player, Player, Player, Player, Player]
    | [Player, Player, Player, Player, Player, Player, Player, Player, Player]
    | [Player, Player, Player, Player, Player, Player, Player, Player, Player, Player];
  rounds: Round[];
  /**
   * Every field that is null because the source could not provide it, with the reason. Missing data is null plus an entry here, never 0.
   */
  unavailable: Unavailable[];
}
export interface Source {
  kind: "synthetic" | "vrf" | "grid" | "manual";
  parser: string | null;
  parser_version: string | null;
  game_version: string | null;
  imported_at: string | null;
}
export interface MatchInfo {
  id: Id;
  map: MapRef;
  started_at: string | null;
  mode: string | null;
}
export interface MapRef {
  /**
   * valorant-api.com map uuid when known.
   */
  id: string | null;
  name: string;
}
export interface Team {
  id: Id;
  name: string;
}
export interface Player {
  id: Id;
  team_id: Id;
  name: string;
  agent: AgentRef | null;
}
export interface AgentRef {
  /**
   * valorant-api.com agent uuid when known.
   */
  id: string | null;
  name: string;
}
export interface Round {
  number: number;
  attacking_team_id: Id;
  winner_team_id: Id | null;
  end_reason: "elimination" | "spike_detonated" | "spike_defused" | "time_expired" | "surrender" | null;
  /**
   * From barrier drop to round end.
   */
  duration_ms: number | null;
  /**
   * Rounds won per team id after this round.
   */
  score_after: {
    [k: string]: number;
  } | null;
  /**
   * Nominal rate of the tracks. Samples may still be irregular; t_ms is authoritative.
   */
  sample_rate_hz: number | null;
  tracks: Track[];
  /**
   * Sorted by t_ms.
   */
  events: Event[];
}
/**
 * One player's positions in one round, as parallel arrays of equal length. A gap between two samples longer than twice the nominal interval means the position is unknown there, not that the player stood still.
 */
export interface Track {
  player_id: Id;
  t_ms: number[];
  x: number[];
  y: number[];
}
export interface AbilityCastEvent {
  type: "ability_cast";
  t_ms: number;
  player_id: Id;
  ability: AbilityRef;
  position: Point | null;
  /**
   * Where the caster stood. Never where the ability landed.
   */
  position_kind: "caster";
}
export interface AbilityRef {
  /**
   * valorant-api.com slot names.
   */
  slot: "Grenade" | "Ability1" | "Ability2" | "Ultimate" | null;
  name: string | null;
}
export interface Point {
  x: number;
  y: number;
}
export interface KillEvent {
  type: "kill";
  t_ms: number;
  /**
   * The killer. null for deaths with no killer.
   */
  player_id: Id | null;
  victim_id: Id;
  position: Point | null;
  victim_position: Point | null;
}
export interface PlantEvent {
  type: "plant";
  t_ms: number;
  player_id: Id | null;
  site: "A" | "B" | "C" | null;
  position: Point | null;
}
export interface DefuseEvent {
  type: "defuse";
  t_ms: number;
  player_id: Id | null;
  position: Point | null;
}
export interface Unavailable {
  /**
   * JSON pointer, or a pattern such as /rounds/* /events/* /position.
   */
  path: string;
  reason: string;
}
