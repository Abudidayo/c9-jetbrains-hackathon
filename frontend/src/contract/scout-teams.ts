/**
 * GENERATED FILE - DO NOT EDIT.
 * Source: contract/scout-teams.schema.json
 * Regenerate with `npm run gen:types` (from frontend/). CI fails if this file is stale.
 */

/**
 * Teams in the local data with the maps they have games on. Served by the local API (GET /api/v1/scout/teams).
 */
export interface ScoutTeams {
  /**
   * True when every row is invented. Absent or false for data read from local extracts.
   */
  synthetic?: boolean;
  teams: {
    id: string;
    name: string | null;
    games: number;
    maps: {
      map: string;
      games: number;
    }[];
  }[];
}
