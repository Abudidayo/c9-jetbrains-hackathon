/**
 * GENERATED FILE - DO NOT EDIT.
 * Source: contract/utility-dataset.schema.json
 * Regenerate with `npm run gen:types` (from frontend/). CI fails if this file is stale.
 */

/**
 * Every ability cast by one team on one map, with the rounds and games they belong to. Served by the local API (GET /api/v1/scout/utility). Counts and filters are computed by the client from these rows. Positions are where the caster stood, in game coordinates; nothing here is a landing position.
 */
export interface UtilityDataset {
  schema_version: "0.1.0";
  /**
   * True when every row is invented. Absent or false for data read from local extracts.
   */
  synthetic?: boolean;
  team: TeamRef;
  /**
   * Lower-case map name, for example "ascent".
   */
  map: string;
  /**
   * Cast positions are the caster's position.
   */
  position_kind: "caster";
  /**
   * What the source does not carry, for example "landing_position".
   */
  unavailable: string[];
  /**
   * How rounds[].round_type was assigned. A display definition, in credits.
   */
  round_type_rule: {
    pistol_rounds: number[];
    half_buy_from: number;
    full_buy_from: number;
    basis: string;
  };
  games: Game[];
  rounds: Round[];
  players: Player[];
  /**
   * The abilities that appear in casts, placeables first.
   */
  abilities: Ability[];
  casts: Cast[];
}
export interface TeamRef {
  id: string;
  name: string | null;
}
export interface Game {
  id: string;
  series_id: string;
  /**
   * ISO 8601 time the game started.
   */
  started_at: string | null;
  patch: string | null;
  opponent: TeamRef;
  score: number | null;
  opponent_score: number | null;
  won: boolean | null;
}
export interface Round {
  game_id: string;
  round: number;
  side: "attack" | "defense";
  won: boolean | null;
  /**
   * Sum of the team's loadout values at the end of buy phase, in credits.
   */
  team_loadout: number | null;
  round_type: "pistol" | "eco" | "half_buy" | "full_buy" | "unknown";
}
export interface Player {
  id: string;
  name: string | null;
  /**
   * Agents this player cast with in these games.
   */
  agents: string[];
}
export interface Ability {
  id: string;
  name: string;
  category:
    "placeable" | "recon" | "smoke" | "stall" | "flash" | "movement" | "support" | "ultimate" | "other";
  agents: string[];
}
export interface Cast {
  game_id: string;
  round: number;
  player_id: string;
  /**
   * The caster's agent in that game, lower case.
   */
  agent: string | null;
  /**
   * Ability id; see abilities[].
   */
  ability: string;
  phase: "buy" | "live";
  /**
   * Milliseconds since the barriers dropped. Null for a cast during buy phase.
   */
  t_ms: number | null;
  x: number;
  y: number;
  /**
   * Facing as a unit vector on the map plane, in game axes. Null when unknown.
   */
  view_x: number | null;
  view_y: number | null;
  /**
   * "supplement": interpolated from movement frames around the cast. "feed": the position on the cast event, which can trail the real one.
   */
  position_source: "supplement" | "feed";
}
