import type { components } from "../../api/schema";
import {
  brightness, heatStyle, leftOutMayHold, leftOutNote, noTeamNote, PEAK, placeNotRecorded, plural, spotOpacity, spotsOf, THIN_PEAK,
  thinPicture, unitWord, type HeatKind, type HeatUnit,
} from "./heatDrawing";
import type { DrawnSpot } from "./HeatSpots";
import type { HeatmapState } from "./useHeatmapState";

type HeatStats = components["schemas"]["HeatStats"];
type HeatTeam = components["schemas"]["HeatTeam"];
type HeatPlayer = components["schemas"]["HeatPlayer"];
type HeatLayer = components["schemas"]["HeatLayer"];
type Team = components["schemas"]["Team"];
type Project = (point: { x: number; y: number }) => { x: number; y: number };

export const sideWords = { attacker: "attack", defender: "defense" } as const;
export const partWords = { before_plant: "before the plant", after_plant: "after the plant" } as const;
export const kindNames: Record<HeatKind, string> = { positions: "Positions", kills: "Kills", deaths: "Deaths" };

type Side = keyof typeof sideWords;

/**
 * What the Heatmap's map says about the answer drawn, in a coach's words, with what every number was counted over:
 * the key ("9 moments on attack over 2 rounds of this game."), why nothing is drawn, and the notes on what was left
 * out. The words come from the answer's own filters, so an answer for old filters is never named by new ones. The
 * numbers are the service's. The live map and a snapshot of it both say it this way.
 */
export function heatMapWords({ data, shown, teamId, kind, side: askedSide }: {
  data: HeatStats | null; shown: Shown; teamId: string | undefined; kind: HeatKind;
  /** The side picked, for before the answer is here. */
  side: Side;
}) {
  const several = (data?.game_ids.length ?? 1) > 1;
  const asked = data?.filters;
  const side = sideWords[asked?.side ?? askedSide];
  const part = asked?.part ? ` ${partWords[asked.part]}` : "";
  const pickedRounds = asked?.rounds ?? null;
  const { layer, who } = shown;
  const scope = pickedRounds
    ? pickedRounds.length === 1 ? `round ${pickedRounds[0]}` : "the picked rounds"
    : several ? "these games" : "this game";
  // The rounds the layer drawn was counted over. Each layer has its own: with no layer, nothing was built from any.
  const roundCount = layer?.counted_over.round_count;
  const builtFrom = roundCount === undefined ? null
    : pickedRounds ? plural(roundCount, "picked round")
      : several ? `${plural(roundCount, "round")} of these games` : plural(roundCount, "round");
  // What the count shown was counted for, from the answer's own filters: the side, the part and the rounds.
  const counted = (count: number, unit: HeatUnit) => `${unitWord(count, unit)} on ${side}${part}`;
  const total = layer?.total;
  // Null when how many were counted with no recorded position is itself not recorded.
  const unplaced = layer ? layer.unplaced : null;
  // Kills or deaths with no recorded team, and rounds left out, could hold some of this layer, and so could kills or
  // deaths with no recorded position when their number is not recorded: then a zero placed is never written as none.
  const noTeam = data && kind !== "positions" ? noTeamNote(data.unassigned_by_kind, kind, several) : null;
  const leftOutHolds = Boolean(data && leftOutMayHold(data.excluded_rounds, teamId ?? "", kind));
  const nonePlaced = total === 0 && (unplaced === null || (unplaced === 0 && Boolean(noTeam || leftOutHolds)));
  // Why nothing is drawn, once the answer is here. Nothing drawn is never shown as an empty map.
  let empty: string | null = null;
  if (!data) empty = null;
  else if (!layer) empty = "Not recorded.";
  else if (total === null) empty = `Not recorded: ${who} played no counted rounds on ${side} in ${scope}.`;
  else if (total === 0 && unplaced !== null && unplaced > 0) {
    empty = `${who} ${shown.player ? "has" : "have"} ${counted(unplaced, layer.unit)} over ${builtFrom}, ${placeNotRecorded(unplaced)}.`;
  } else if (nonePlaced) {
    empty = [
      `No ${layer.unit}${part} on ${side} were placed for ${who} over ${builtFrom}.`,
      noTeam && `${noTeam.text}.`,
      leftOutHolds && "Rounds left out (below) may hold some.",
    ].filter(Boolean).join(" ");
  } else if (total === 0) empty = `${who} ${shown.player ? "has" : "have"} no ${layer.unit}${part} on ${side} over ${builtFrom}.`;
  const key = layer && total ? `${counted(total, layer.unit)} over ${builtFrom}` : null;
  const notes = [
    data && leftOutNote(data.excluded_rounds, teamId ?? "", kind, several),
    layer?.unplaced && total
      ? `${unitWord(layer.unplaced, layer.unit).replace(" ", " more ")} on ${side}${part} over ${builtFrom} had no recorded position, so ${layer.unplaced === 1 ? "it is" : "they are"} not drawn.`
      : null,
    // Said with why nothing is drawn when the layer has nothing placed, so only said here otherwise.
    noTeam && !nonePlaced ? `${noTeam.text}, so ${noTeam.one ? "it is" : "they are"} on neither team's map.` : null,
  ].filter((note): note is string => Boolean(note));
  return { several, side, part, builtFrom, counted, key, empty, notes };
}

export function playerName(player: Pick<HeatPlayer, "name">) {
  return player.name?.trim() || "Unknown player";
}

/**
 * What the map shows: the team or one of its players, the layer asked for, and the rounds that layer was counted over.
 * Each layer has its own rounds: a round with no barrier time counts for kills and deaths but not for positions.
 */
export interface Shown {
  team: HeatTeam | undefined;
  player: HeatPlayer | undefined;
  /** The team's name, or the player's. */
  who: string;
  /** The layer asked for, with the rounds it was counted over (`counted_over`). */
  layer: HeatLayer | null;
}

export function shownOf(data: HeatStats | null, state: Pick<HeatmapState, "teamId" | "playerId" | "kind">,
  teams: Team[]): Shown {
  const { teamId, playerId, kind } = state;
  const team = data?.teams.find((item) => item.team_id === teamId);
  const player = team?.players.find((item) => item.player_id === playerId);
  const teamName = teams.find((item) => item.id === teamId)?.name?.trim() || "This team";
  // A player picked but not in the answer has nothing to show: the team's numbers are never shown in their place.
  const subject = playerId === null ? team : player;
  return {
    team,
    player,
    who: player ? playerName(player) : teamName,
    layer: subject?.[kind] ?? null,
  };
}

/** Names one drawn picture, so a change of filter, team, player or layer cross-fades. */
export function pictureKey(data: HeatStats | null, state: Pick<HeatmapState, "teamId" | "playerId" | "kind">, extra = "") {
  return JSON.stringify([data?.game_ids, data?.filters, state.teamId, state.playerId, state.kind, extra]);
}

/** The spots of one layer, ready to draw. A thin picture is drawn fainter, so it does not look certain. */
export function drawnSpots(layer: HeatLayer | null, kind: HeatKind, cellSize: number, project: Project,
  cellSide: number, options: { thin: boolean; k?: number; radiusScale?: number }): { spots: DrawnSpot[]; k: number } {
  if (!layer?.cells.length) return { spots: [], k: 0 };
  const style = heatStyle[kind];
  const radius = style.radius * cellSide * (options.radiusScale ?? 1);
  const spots = spotsOf(layer.cells, cellSize, project);
  const k = options.k ?? brightness(spots, radius, style.gamma, options.thin ? THIN_PEAK : PEAK);
  return {
    k,
    spots: spots.map((spot) => ({ x: spot.x, y: spot.y, r: radius, o: spotOpacity(spot.count, style.gamma, k) })),
  };
}

/** Whether a layer is too thin to read much into, judged by the rounds that layer itself was counted over. */
export function isThin(layer: HeatLayer | null) {
  return Boolean(layer && thinPicture(layer.counted_over.round_count, layer.total, layer.unit));
}

/**
 * The small map of each player, all on one scale, so the same count is as bright on every small map: the faintest of
 * the players' own scales, which brings the brightest place of any small map to the peak. A thin player's small map says so
 * in its label and hover text (DECISIONS D-035) and is never drawn on a scale of its own, which would make its few
 * moments look as bright as another player's many.
 */
export function miniPictures(players: HeatPlayer[], kind: HeatKind, cellSize: number, project: Project, cellSide: number) {
  const options = { thin: false, radiusScale: 1.2 };
  const own = players.map((player) => drawnSpots(player[kind], kind, cellSize, project, cellSide, options).k)
    .filter((k) => k > 0);
  const k = Math.min(...own, Infinity);
  return players.map((player) => ({
    player,
    thin: isThin(player[kind]),
    spots: own.length ? drawnSpots(player[kind], kind, cellSize, project, cellSide, { ...options, k }).spots : [],
  }));
}

/**
 * What a player's small map can say about a layer. Counted, but none of it placed on the map: said so, never drawn as
 * an empty map with a 0. Nothing placed, but some could be in kills or deaths with no team or in rounds left out
 * (`unsure`): not a zero either.
 */
export function miniFacts(layer: HeatLayer | null | undefined, unsure: boolean) {
  const total = layer?.total;
  const missing = total === null || total === undefined;
  const placeless = total === 0 && typeof layer?.unplaced === "number" && layer.unplaced > 0;
  return { layer: layer ?? null, total: missing ? null : total, missing, placeless, unsure: total === 0 && !placeless && unsure };
}

/**
 * What a player's small map shows, with what it was counted over: "9 moments over 2 rounds". The numbers are the
 * service's, as it counted them.
 */
export function miniSummary({ player, kind, thin, stale, unsure }: {
  player: HeatPlayer; kind: HeatKind; thin: boolean; stale: boolean; unsure: boolean;
}, noTeamText: string | null) {
  const facts = miniFacts(player[kind], unsure);
  const { layer } = facts;
  // Said only of a layer that was counted, over the rounds it was counted over.
  const rounds = layer && plural(layer.counted_over.round_count, "round");
  return stale ? "updating"
    : facts.missing ? "not recorded"
      : facts.placeless ? `${unitWord(layer!.unplaced!, layer!.unit)} over ${rounds}, ${placeNotRecorded(layer!.unplaced!)}`
        : facts.unsure ? `no ${layer!.unit} placed over ${rounds}. ${noTeamText ?? "Rounds left out may hold some"}`
          : `${unitWord(facts.total!, layer!.unit)} over ${rounds}${thin ? ", too few to read much into" : ""}`;
}
