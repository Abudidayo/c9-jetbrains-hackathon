import { getMapByName } from "../../map";
import type { Side } from "../../map/orientation";
import { mapProjection } from "../../map/projection";
import type { Drawing } from "../draw/drawings";
import { sideWords } from "../heatmap/shown";
import type { HeatmapState } from "../heatmap/useHeatmapState";
import { clockLabel } from "../roundClock";
import type { UtilityState } from "../utility/useUtilityState";
import { utilityView } from "../utility/utilityView";
import {
  drawingsIn, placeName, regionOf, type HeatChoice, type PartTarget, type RoundMoment, type SnapshotView, type Taken,
  type UtilityChoice,
} from "./snapshotView";

/** The map on screen when the camera is used: which map, the coach's drawings, and what the map shows. */
export interface MapNow {
  mapName: string | null;
  /** Which way the map is turned on screen, so a box picked on it is read the same way. */
  viewFrom: Side;
  /** Board units to one pixel of the map on screen, the size the drawings' labels are drawn at. */
  unit: number;
  drawings: Drawing[];
  shows:
    | { kind: "replay_map"; round_number: number; seconds: number }
    | { kind: "utility_map"; utility: UtilityChoice; words: string }
    | { kind: "heat_map"; heatmap: HeatChoice; words: string };
}

/** What the review shows when the camera is used, as far as a snapshot needs it. */
export interface ReviewNow {
  map: MapNow | null;
  /** The Heatmap tab's filters, for a player's small map. */
  heatmap: HeatChoice;
  /** Where the round bar is, so Open in review goes back to it. Null when the game has no rounds. */
  moment: RoundMoment | null;
}

/** The Heatmap tab's filters as a snapshot keeps them. */
export function heatChoiceOf(state: Pick<HeatmapState,
  "teamId" | "playerId" | "side" | "part" | "kind" | "picking" | "picked" | "otherGames">): HeatChoice {
  return {
    team_id: state.teamId ?? null,
    player_id: state.playerId,
    side: state.side,
    part: state.part === "whole" ? null : state.part,
    kind: state.kind,
    rounds: state.picking ? state.picked : null,
    other_games: state.otherGames,
  };
}

const kindWords = { positions: "positions", kills: "kills", deaths: "deaths" } as const;

/** What a heat map shows, in a coach's words: "where Sentinels were on attack". */
export function heatWords(choice: HeatChoice, who: string) {
  const side = sideWords[choice.side];
  return choice.kind === "positions"
    ? `where ${who} ${choice.player_id ? "was" : "were"} on ${side}`
    : `${who}'s ${kindWords[choice.kind]} on ${side}`;
}

/**
 * The Utility tab's choices as a snapshot keeps them: the team, player and ability on screen, which are the coach's
 * choices or the first ones the tab made, so the picture shows what the coach saw.
 */
export function utilityChoiceOf(state: UtilityState, firstTeamId: string | undefined) {
  const view = state.shown ? utilityView(state.shown, state, firstTeamId) : undefined;
  const player = view?.player;
  const ability = view?.ability;
  // The side and part of the answer on screen: while the next one is counted, the map still shows the last one.
  const filters = state.shown?.filters ?? state;
  const choice: UtilityChoice = {
    side: filters.side,
    part: filters.part,
    team_id: view?.teamId ?? state.teamId ?? null,
    player_id: player?.player_id ?? state.player?.playerId ?? null,
    agent: player ? player.agent : state.player?.agent ?? null,
    ability_id: ability?.row.ability_id ?? state.abilityId ?? null,
    place: view?.keptPlace ?? null,
  };
  const name = player?.name?.trim();
  const words = ability ? `${name ? `${name}'s ` : ""}${ability.info.name}` : "ability uses";
  return { choice, words };
}

/**
 * A snapshot of what the coach picked: where it came from, so it can be drawn again from the match data and opened
 * again in the review, and a title in the screen's words. The title never holds a number counted from the match.
 */
export function snapshotOf(target: PartTarget, now: ReviewNow): Taken | null {
  switch (target.part) {
    case "heat_player": {
      const heatmap = { ...now.heatmap, player_id: target.playerId };
      const view: SnapshotView = { kind: "heat_player", heatmap, moment: now.moment };
      return { view, title: `Heatmap - ${target.name}, ${kindWords[heatmap.kind]} on ${sideWords[heatmap.side]}` };
    }
    case "duel":
      return {
        view: { kind: "duel", row_player_id: target.row, col_player_id: target.col, moment: now.moment },
        title: `Duels - ${target.name}`,
      };
    case "economy_team":
      return {
        view: {
          kind: "economy_team", team_id: target.teamId, round_number: target.round,
          // The moment in the round bar, so Open in review goes back to it. The column is always the bar's round.
          moment: now.moment?.round_number === target.round ? now.moment : null,
        },
        title: `Economy - ${target.name} bought, round ${target.round}`,
      };
    case "map": {
      const map = now.map;
      const info = getMapByName(map?.mapName ?? null);
      if (!map || !info) return null;
      const projection = mapProjection(info, map.viewFrom);
      const box = target.box;
      const region = box ? regionOf(box, projection) : null;
      const drawings = drawingsIn(map.drawings, box, projection, map.unit);
      const place = box ? placeName(info, box, projection) ?? "Part of the map" : info.name;
      const shows = map.shows;
      const base = { region, drawings };
      const moment = now.moment;
      switch (shows.kind) {
        case "replay_map":
          return {
            view: { kind: "replay_map", round_number: shows.round_number, seconds: shows.seconds, ...base },
            title: `Map - ${place}, round ${shows.round_number}, ${clockLabel(shows.seconds)}`,
          };
        case "utility_map":
          return {
            view: { kind: "utility_map", utility: shows.utility, moment, ...base }, title: `Map - ${place}, ${shows.words}`,
          };
        case "heat_map":
          return {
            view: { kind: "heat_map", heatmap: shows.heatmap, moment, ...base }, title: `Map - ${place}, ${shows.words}`,
          };
      }
    }
  }
}
