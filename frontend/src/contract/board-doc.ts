/**
 * GENERATED FILE - DO NOT EDIT.
 * Source: contract/board-doc.schema.json
 * Regenerate with `npm run gen:types` (from frontend/). CI fails if this file is stale.
 */

/**
 * Ties an item to a moment of the referenced match. null means the item is always shown.
 */
export type Pin = {
  round: number;
  t_ms: number;
  /**
   * The item shows while playback is within this many ms of t_ms.
   */
  window_ms: number;
} | null;

/**
 * One saved board: tokens, drawings and notes a person placed on a map. All positions are game coordinates, so items stay in place when the view pans, zooms or flips. A board holds annotations only; it may point at a match but never copies match data.
 */
export interface BoardDoc {
  schema_version: "0.1.0";
  /**
   * Optional. true only in hand-made fixtures; boards saved by the app leave it out.
   */
  synthetic?: boolean;
  id: string;
  name: string;
  map: {
    id: string | null;
    name: string;
  };
  /**
   * Which side the view is drawn from.
   */
  orientation: "attack" | "defense";
  created_at: string;
  updated_at: string;
  /**
   * The match the pins refer to, by id only.
   */
  match_ref: {
    match_id: string;
    source_kind: "synthetic" | "vrf" | "grid" | "manual";
  } | null;
  /**
   * Draw order: later items are on top within their layer.
   */
  items: (Token | Drawing | Note)[];
}
export interface Token {
  kind: "token";
  id: string;
  token_type: "agent" | "ability";
  agent: {
    id: string | null;
    name: string;
  };
  /**
   * null for agent tokens.
   */
  ability: {
    slot: "Grenade" | "Ability1" | "Ability2" | "Ultimate";
    name: string;
  } | null;
  side: "attack" | "defense";
  x: number;
  y: number;
  rotation_deg: number;
  pin: Pin;
}
export interface Drawing {
  kind: "drawing";
  id: string;
  shape: "arrow" | "line" | "freehand" | "rect" | "circle";
  /**
   * Flat x, y pairs in game coordinates. arrow, line, rect and circle use exactly two points: start and end, opposite corners, or centre and a point on the edge.
   *
   * @minItems 4
   */
  points: [number, number, number, number, ...number[]];
  color: string;
  /**
   * Stroke width in screen pixels at zoom 1.
   */
  width: number;
  pin: Pin;
}
export interface Note {
  kind: "note";
  id: string;
  text: string;
  x: number;
  y: number;
  color: string;
  pin: Pin;
}
