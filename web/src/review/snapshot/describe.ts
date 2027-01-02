import type { components } from "../../api/schema";
import { getMapByName, type BoardBox } from "../../map";
import type { Floor } from "../../map/floor";
import type { Side } from "../../map/orientation";
import { mapProjection } from "../../map/projection";
import type { Drawing } from "../draw/drawings";
import { partWords, sideWords } from "../heatmap/shown";
import type { HeatmapState } from "../heatmap/useHeatmapState";
import { clockWords, roundDuration, type ClockWords } from "../roundClock";
import type { UtilityState } from "../utility/useUtilityState";
import { utilityView } from "../utility/utilityView";
import {
  drawingsIn, placeName, regionOf, type HeatChoice, type PartTarget, type RoundMoment, type SnapshotView, type StatsPair,
  type Taken, type UtilityChoice,
} from "./snapshotView";

/** The map on screen when the camera is used: which map, the coach's drawings, and what the map shows. */
export interface MapNow {
  mapName: string | null;
  /** Which way the map is turned on screen, so a box picked on it is read the same way. */
  viewFrom: Side;
  /** Board units to one pixel of the map on screen, the size the drawings' labels are drawn at. */
  unit: number;
  floor: Floor | null;
  drawings: Drawing[];
  /** The labels' plates as the browser drew them on the map, by drawing (`drawnPlates`). */
  plates?: Map<string, BoardBox>;
  shows:
    | { kind: "replay_map"; round_number: number; seconds: number }
    | { kind: "utility_map"; utility: UtilityChoice; words: string }
    | { kind: "heat_map"; heatmap: HeatChoice; words: string }
    // The Stats map: a Duels cell's fights, or every kill in the round bar's round on Economy. Without a cell, the
    // Duels map has no fights to show.
    | { kind: "stats_map"; stats: "duels"; pair: StatsPair | null; words: string }
    | { kind: "stats_map"; stats: "economy"; words: string };
}

/** What the review shows when the camera is used, as far as a snapshot needs it. */
export interface ReviewNow {
  map: MapNow | null;
  /** The Heatmap tab's filters, for a player's small map and the panels of the Heatmap tab. */
  heatmap: HeatChoice;
  /** The Utility tab's choices and what they show in words, for the panels of the Utility tab. */
  utility: UtilityNow;
  /** Where the round bar is, so Open in review goes back to it. Null when the game has no rounds. */
  moment: RoundMoment | null;
}

/**
 * The Heatmap tab's filters as a snapshot keeps them: those of the picture on screen. While the answer for new filters
 * is counted, the last answer is still drawn, so its side, part, rounds and games are kept, not the ones asked for.
 * The team, player and layer are drawn at once from whichever answer is on screen.
 */
export function heatChoiceOf(state: Pick<HeatmapState, "teamId" | "playerId" | "kind" | "drawn">): HeatChoice {
  const { drawn } = state;
  return {
    team_id: state.teamId ?? null,
    player_id: state.playerId,
    side: drawn.side,
    part: drawn.part === "whole" ? null : drawn.part,
    kind: state.kind,
    rounds: drawn.rounds,
    other_games: drawn.otherGames,
  };
}

/**
 * The Heatmap tab's filters as asked for, also while their answer is still counted: what take control sends and
 * follows, so a filter changed and changed back quickly is never missed, and a change of the person's own counts at once.
 */
export function heatAskedOf(state: Pick<HeatmapState, "teamId" | "playerId" | "kind" | "side" | "part" | "picking" | "picked" | "otherGames">): HeatChoice {
  const { side, part, picking, picked, otherGames } = state;
  return heatChoiceOf({ ...state, drawn: { side, part, rounds: picking ? picked : null, otherGames } });
}

const kindWords = { positions: "positions", kills: "kills", deaths: "deaths" } as const;

const listed = (numbers: number[]) =>
  numbers.length === 1 ? `round ${numbers[0]}` : `rounds ${numbers.slice(0, -1).join(", ")} and ${numbers.at(-1)}`;

/**
 * What a heat map was counted for beyond its side, all of it the coach's choice: the part of the round, the picked
 * rounds and the games added. " before the plant, rounds 3 and 5".
 */
function heatScopeWords(choice: HeatChoice) {
  const part = choice.part ? ` ${partWords[choice.part]}` : "";
  const rounds = choice.rounds ? `, ${choice.rounds.length ? listed([...choice.rounds].sort((a, b) => a - b)) : "no rounds picked"}` : "";
  const games = choice.other_games.length ? `, this game and ${choice.other_games.length} more` : "";
  return `${part}${rounds}${games}`;
}

/** What a heat map shows, in a coach's words: "where Sentinels were on attack, rounds 3 and 5". */
export function heatWords(choice: HeatChoice, who: string) {
  const side = sideWords[choice.side];
  const what = choice.kind === "positions"
    ? `where ${who} ${choice.player_id ? "was" : "were"} on ${side}`
    : `${who}'s ${kindWords[choice.kind]} on ${side}`;
  return `${what}${heatScopeWords(choice)}`;
}

/** The Utility tab's choices as a snapshot keeps them, and what they show in words. */
export interface UtilityNow {
  choice: UtilityChoice;
  /** The ability on screen: "Cy's Dark Cover on attack". */
  words: string;
  /** The player's abilities on screen: "Cy's abilities on attack". */
  choiceWords: string;
}

/**
 * The Utility tab's choices as a snapshot keeps them: the team, player and ability on screen, which are the coach's
 * choices or the first ones the tab made, so the picture shows what the coach saw.
 */
export function utilityChoiceOf(state: UtilityState, firstTeamId: string | undefined, { asked = false } = {}): UtilityNow {
  const view = state.shown ? utilityView(state.shown, state, firstTeamId) : undefined;
  const player = view?.player;
  const ability = view?.ability;
  // The side and part of the answer on screen: while the next one is counted, the map still shows the last one. Take
  // control sends the ones asked for, as `heatAskedOf`.
  const filters = asked ? state : state.shown?.filters ?? state;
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
  const what = ability ? `${name ? `${name}'s ` : ""}${ability.info.name}` : "ability uses";
  // The side and part the uses were counted for, as the Utility tab's filters name them.
  const side = choice.side ? ` on ${sideWords[choice.side]}` : "";
  const part = choice.part ? ` ${partWords[choice.part]}` : "";
  return { choice, words: `${what}${side}${part}`, choiceWords: `${name ? `${name}'s` : "the"} abilities${side}${part}` };
}

/**
 * The name of the map or of a box on it, as the screen gives it: the whole map is "Whole map", as on the board, and a
 * box is named by the place nearest its middle.
 */
export function mapPlace(map: MapNow, box: BoardBox | undefined): string {
  if (!box) return "Whole map";
  const info = getMapByName(map.mapName);
  return (info && placeName(info, box, mapProjection(info, map.viewFrom))) ?? "Part of the map";
}

/** Why what was picked can't be taken, in plain words. */
export interface NotTaken {
  why: string;
}

/**
 * A snapshot of what the coach picked: where it came from, so it can be drawn again from the match data and opened
 * again in the review, and a title in the screen's words. The title never holds a number counted from the match. A
 * moment of the Replay is named by the time left on the in-game clock, which SnapshotClock shows under the title from
 * the round's record each time, so it is not in the title. When it can't be taken, it says why.
 */
export function snapshotOf(target: PartTarget, now: ReviewNow): Taken | NotTaken {
  switch (target.part) {
    case "heat_player": {
      const heatmap = { ...now.heatmap, player_id: target.playerId };
      const view: SnapshotView = { kind: "heat_player", heatmap, moment: now.moment };
      return {
        view, title: `Heatmap - ${target.name}, ${kindWords[heatmap.kind]} on ${sideWords[heatmap.side]}${heatScopeWords(heatmap)}`,
      };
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
    case "utility_choice":
      return {
        view: { kind: "utility_choice", utility: now.utility.choice, moment: now.moment },
        title: `Utility - ${now.utility.choiceWords}`,
      };
    case "utility_places":
      return {
        view: { kind: "utility_places", utility: now.utility.choice, moment: now.moment },
        title: `Utility - ${now.utility.words}, by place`,
      };
    case "duels_table":
      return { view: { kind: "duels_table", moment: now.moment }, title: `Duels - ${target.name}, all players` };
    case "economy_chart":
      return { view: { kind: "economy_chart", moment: now.moment }, title: `Economy - ${target.name} loadouts by round` };
    case "economy_player":
      return {
        view: {
          kind: "economy_player", team_id: target.teamId, player_id: target.playerId, round_number: target.round,
          moment: now.moment?.round_number === target.round ? now.moment : null,
        },
        title: `Economy - ${target.name}'s loadout, round ${target.round}`,
      };
    case "heat_players": {
      const { heatmap } = now;
      return {
        view: { kind: "heat_players", heatmap, moment: now.moment },
        title: `Heatmap - each ${target.name} player, ${kindWords[heatmap.kind]} on ${sideWords[heatmap.side]}${heatScopeWords(heatmap)}`,
      };
    }
    case "heat_notes":
      return {
        view: { kind: "heat_notes", heatmap: now.heatmap, moment: now.moment },
        title: `Heatmap - key and notes, ${heatWords(now.heatmap, target.name)}`,
      };
    case "round_team": {
      const moment = now.moment;
      if (!moment) return { why: "No round of this game is on record, so the round has nothing to show in a snapshot." };
      return {
        view: { kind: "round_team", team_id: target.teamId, round_number: moment.round_number, seconds: moment.seconds },
        title: `Replay - ${target.name}, round ${moment.round_number}`,
      };
    }
    case "map": {
      const map = now.map;
      if (!map) return { why: "No round of this game is on record, so the map has nothing to show in a snapshot." };
      if (map.shows.kind === "stats_map" && map.shows.stats === "duels" && !map.shows.pair) {
        return { why: "Point at or open a cell in the Duels table first, so the map has fights to show." };
      }
      const info = getMapByName(map.mapName);
      if (!info) {
        return {
          why: map.mapName
            ? `There is no picture of ${map.mapName}, so the map can't go in a snapshot.`
            : "This game's map was not recorded, so the map can't go in a snapshot.",
        };
      }
      const projection = mapProjection(info, map.viewFrom);
      const box = target.box;
      const region = box ? regionOf(box, projection) : null;
      const drawings = drawingsIn(map.drawings, box, projection, map.unit, map.floor, map.plates);
      const place = mapPlace(map, box);
      const shows = map.shows;
      const base = { region, drawings };
      const moment = now.moment;
      switch (shows.kind) {
        case "replay_map":
          return {
            view: { kind: "replay_map", round_number: shows.round_number, seconds: shows.seconds, ...base },
            title: `Map - ${place}, round ${shows.round_number}`,
          };
        case "utility_map":
          return {
            view: { kind: "utility_map", utility: shows.utility, moment, ...base }, title: `Map - ${place}, ${shows.words}`,
          };
        case "heat_map":
          return {
            view: { kind: "heat_map", heatmap: shows.heatmap, moment, ...base }, title: `Map - ${place}, ${shows.words}`,
          };
        case "stats_map":
          return {
            view: {
              kind: "stats_map", stats: shows.stats, pair: shows.stats === "duels" ? shows.pair : null, moment, ...base,
            },
            title: `Map - ${place}, ${shows.words}`,
          };
      }
    }
  }
}

type Round = components["schemas"]["Round"];

/**
 * The moment of a round a snapshot draws, or null when it draws none. The Replay's map and round roster draw a moment;
 * the other tabs keep where the round bar was only to go back to it, so their pictures have no clock.
 */
export function drawnMoment(view: SnapshotView | null | undefined) {
  return view?.kind === "replay_map" || view?.kind === "round_team"
    ? { round_number: view.round_number, seconds: view.seconds }
    : null;
}

/**
 * What the in-game clock showed at the snapshot's moment, worked out again from the round's record each time it is
 * shown, as the picture is: the saved snapshot keeps only the moment (DECISIONS D-037). Null when the snapshot draws
 * no moment, or its round is not in the record (the picture says so).
 */
export function snapshotClock(view: SnapshotView | null | undefined, rounds: Round[] | null | undefined): ClockWords | null {
  const moment = drawnMoment(view);
  const round = moment && rounds?.find((item) => item.number === moment.round_number);
  if (!moment || !round) return null;
  // The picture is drawn no later than the round's recorded end, so the clock is read there too.
  const duration = roundDuration(round.started_at, round.ended_at);
  const seconds = duration === null ? moment.seconds : Math.min(moment.seconds, duration);
  return clockWords(round.clock, seconds, round.missing.clock);
}
