import type { Id, MatchTimeline, Point } from "@/contract/match-timeline";

/** What `analyzeMatch` returns. Plain JSON-serialisable data, no functions, no references into the input. */

export type Side = "attack" | "defense";

export type ObservationKind =
  "opening_utility_order" | "opening_cast_area" | "first_contact_location" | "first_death_player";

/**
 * One event the UI can jump to. `event_index` is the index into `rounds[round_index].events` of the analysed match.
 * `player_id` is the player the moment is about: the caster for a cast, the planter for a plant, the victim for a
 * death, the killer for a first kill (null when the source has no killer).
 */
export interface Moment {
  t_ms: number;
  player_id: Id | null;
  event_index: number;
  label: string;
}

/**
 * One round that counts toward k. `round` is `Round.number`; `round_index` is the index into `MatchTimeline.rounds`,
 * so the reference stays unambiguous. `winner_team_id` is the round outcome as a plain fact. It is shown next to the
 * round and never used as a reason or a filter.
 */
export interface RoundRef {
  round: number;
  round_index: number;
  winner_team_id: Id | null;
  moments: Moment[];
}

export interface CastRef {
  agent: string;
  ability: string;
}

export interface OpeningUtilityOrderDetail {
  sequence: CastRef[];
  window_ms: number;
  /** The sequence is an ordered subsequence of the team's casts: same order, other casts may sit between them. */
  matching: "ordered_subsequence";
  /** Other sequences of the same length that matched in exactly the same rounds and overlap this one. Not listed. */
  collapsed_similar_sequences: number;
}

export interface OpeningCastAreaDetail {
  cast: CastRef;
  window_ms: number;
  /** Largest allowed distance between any two casts of the group, in game units. */
  radius: number;
  /** Where the caster stood, never where the ability landed. */
  position_kind: "caster";
  /** Mean of the cast positions, in game coordinates, for drawing the area. */
  centroid: Point;
  /** Largest actual distance between two casts of the group, in game units. */
  max_distance: number;
  /** Name of the area when `describeArea` was given and named every cast of the group the same. */
  area_label: string | null;
}

export type FirstContactDetail =
  | {
      subject: "first_kill_area";
      area_label: string;
      /** The area is where the victim of the first kill was when they died. */
      position_kind: "victim";
    }
  | {
      subject: "plant_site";
      site: "A" | "B" | "C";
    };

export interface FirstDeathPlayerDetail {
  player_id: Id;
  player_name: string;
  agent: string | null;
}

interface ObservationBase {
  /** Stable and deterministic: the same match gives the same ids. Built from kind, team, side and the pattern. */
  id: string;
  team_id: Id;
  side: Side;
  /** One plain English sentence. Descriptive count of this match only. */
  sentence: string;
  /** Rounds in which the pattern was seen. Equals `rounds.length`. */
  k: number;
  /** Rounds in which it could have happened. */
  n: number;
  unit: "rounds";
  /** The k rounds, ordered by round number. */
  rounds: RoundRef[];
}

export type Observation = ObservationBase &
  (
    | { kind: "opening_utility_order"; detail: OpeningUtilityOrderDetail }
    | { kind: "opening_cast_area"; detail: OpeningCastAreaDetail }
    | { kind: "first_contact_location"; detail: FirstContactDetail }
    | { kind: "first_death_player"; detail: FirstDeathPlayerDetail }
  );

export type SkipCode =
  | "round_attacker_unknown"
  | "side_below_minimum_rounds"
  | "cast_identity_unknown"
  | "cast_position_unavailable"
  | "area_labeller_unavailable"
  | "kill_position_unavailable"
  | "area_not_labelled"
  | "plant_site_unknown"
  | "victim_unknown";

/** Data that was left out instead of guessed. Counts are per kind and must not be added across kinds. */
export interface SkippedItem {
  code: SkipCode;
  kind: ObservationKind | "all";
  reason: string;
  count: number;
  unit: "casts" | "rounds" | "kills" | "plants" | "team_sides";
}

export interface FeedbackReport {
  match_id: Id;
  generated_from: { rounds: number; source_kind: MatchTimeline["source"]["kind"] };
  /** The bars every observation had to clear. Lets the UI explain an empty or short list. */
  parameters: {
    opening_window_ms: number;
    min_eligible_rounds: number;
    min_observed_rounds: number;
    cast_area_radius: number;
  };
  observations: Observation[];
  skipped: SkippedItem[];
  /** Set when `observations` is empty, null otherwise. */
  empty_reason: string | null;
}

export interface AnalyzeOptions {
  /**
   * Names the map area around a game-coordinate point ("A Main"), or null when it cannot. Injected so this module does
   * not depend on the maps module. Without it, area labels are not given and `first_contact_location` is skipped for
   * first kills.
   */
  describeArea?: (mapId: string, point: Point) => string | null;
}
