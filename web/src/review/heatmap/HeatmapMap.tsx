import { useMemo, useRef, useState, type PointerEvent } from "react";
import { ApiError } from "../../api/client";
import type { components } from "../../api/schema";
import { getMapByName, mapImageUrl, MapView, type MapLayer } from "../../map";
import { mapProjection } from "../../map/projection";
import { useMapImage } from "../../map/useMapImage";
import { onFloor, readFloor } from "./floor";
import { busiestPlaces, heatAt, heatStyle, leftOutNote, placeNotRecorded, plural, thinPicture, unitWord } from "./heatDrawing";
import { HeatSpots } from "./HeatSpots";
import { drawnSpots, partWords, pictureKey, shownOf, sideWords } from "./shown";
import type { HeatmapState } from "./useHeatmapState";
import "./heatmap.css";

type Game = components["schemas"]["Game"];

const emptyTimeline: components["schemas"]["Timeline"] = { game_id: "", round_number: 0, players: [], events: [], missing: {} };
const emptyTime = "1970-01-01T00:00:00Z";

interface HeatmapMapProps {
  game: Game;
  state: HeatmapState;
  coachTeamId: string;
  /** The coach's drawings, above the heat. */
  children?: MapLayer;
}

const footnotes = {
  positions: (lead: number) => [
    "Positions are known only when something happened (an ability, damage, a spike plant), so this shows where players were at those moments, and where each one stood when counting starts.",
    `Counts from ${plural(lead, "second")} before the barriers drop.`,
  ],
  kills: () => ["Each kill is drawn where the killer was last recorded, at or before the kill."],
  deaths: () => ["Each death is drawn where the player who died was last recorded, at or before the death. Teamkills and self-kills count as deaths."],
};

/** The Heatmap's map: the heat of the team or player picked in the side panel, what it is built from, and its limits. */
export function HeatmapMap({ game, state, coachTeamId, children }: HeatmapMapProps) {
  const { data, stale, loading, error } = state.answer;
  const map = getMapByName(game.map);
  const view = useMemo(() => map && mapProjection(map, "attacker"), [map]);
  const art = useMapImage(mapImageUrl(game.map));
  // Where the floor is, from the same picture that keeps the heat to the floor.
  const floor = useMemo(() => art.image ? readFloor(art.image) : null, [art.image]);
  const board = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ cell_x: number; cell_y: number; left: number; top: number } | null>(null);
  const several = (data?.game_ids.length ?? 1) > 1;

  const { teamId, playerId, kind } = state;
  const shown = useMemo(() => shownOf(data, { teamId, playerId, kind }, game.teams),
    [data, teamId, playerId, kind, game.teams]);
  const { layer, roundCount, who } = shown;
  const cellSize = data?.grid.cell_size ?? 400;
  // Every label says what the answer drawn was counted for, from its own filters: while the answer for new filters is
  // on its way the one drawn is for the old filters, and it must not be named by the new ones.
  const asked = data?.filters;
  const side = sideWords[asked?.side ?? state.side];
  const part = asked?.part ? ` ${partWords[asked.part]}` : "";
  const pickedRounds = asked?.rounds ?? null;
  const thin = layer ? thinPicture(roundCount, layer.total, layer.unit) : null;

  const cellSide = useMemo(() => {
    if (!view) return 0;
    const origin = view.project({ x: 0, y: 0 });
    const edge = view.project({ x: cellSize, y: 0 });
    return Math.hypot(edge.x - origin.x, edge.y - origin.y);
  }, [view, cellSize]);
  // The heat only changes with the answer and what is shown, not with the pointer, so it is worked out once for each.
  const spots = useMemo(() => view ? drawnSpots(layer, kind, cellSize, view.project, cellSide, { thin: Boolean(thin) }).spots : [],
    [view, layer, kind, cellSize, cellSide, thin]);
  const counts = useMemo(() => new Map(layer?.cells.map((cell) => [`${cell.cell_x},${cell.cell_y}`, cell.count])), [layer]);
  // The square pointed at, looked up again in the layer drawn now, so a square of an earlier picture is never named.
  const hovered = hover && counts.get(`${hover.cell_x},${hover.cell_y}`);
  const hoveredName = hover && map
    ? busiestPlaces([{ ...hover, count: 0 }], cellSize, map.callouts, 1)[0]?.name
    : null;

  // Point at the heat: the counted square whose drawn glow is under the pointer, the nearest one where glows overlap.
  // Off the floor no heat is drawn, so nothing is answered there. Its tip sits over the square, so moving within one
  // glow changes nothing on screen.
  function point(event: PointerEvent<HTMLDivElement>) {
    const svg = board.current?.querySelector<SVGSVGElement>(".map-board");
    const screen = svg?.getScreenCTM?.();
    if (!svg || !screen || !view || !layer?.cells.length) return setHover(null);
    const local = new DOMPoint(event.clientX, event.clientY).matrixTransform(screen.inverse());
    if (!onFloor(local, floor, view.rotation)) return setHover(null);
    const cell = heatAt({ x: local.x, y: local.y }, layer.cells, cellSize, view.project, heatStyle[kind].radius * cellSide);
    if (!cell) return setHover(null);
    setHover((previous) => {
      if (previous && previous.cell_x === cell.cell_x && previous.cell_y === cell.cell_y) return previous;
      const centre = view.project({ x: (cell.cell_x + 0.5) * cellSize, y: (cell.cell_y + 0.5) * cellSize });
      const top = view.project({ x: (cell.cell_x + 0.5) * cellSize, y: cell.cell_y * cellSize });
      const at = new DOMPoint(centre.x, Math.min(centre.y, top.y, 2 * centre.y - top.y)).matrixTransform(screen);
      const box = board.current!.getBoundingClientRect();
      return { cell_x: cell.cell_x, cell_y: cell.cell_y, left: at.x - box.left, top: at.y - box.top };
    });
  }

  const square = (cell: { cell_x: number; cell_y: number }) => view && [[0, 0], [1, 0], [1, 1], [0, 1]]
    .map(([dx, dy]) => view.project({ x: (cell.cell_x + dx) * cellSize, y: (cell.cell_y + dy) * cellSize }))
    .map(({ x, y }) => `${x},${y}`).join(" ");

  const scope = pickedRounds
    ? pickedRounds.length === 1 ? `round ${pickedRounds[0]}` : `the picked rounds`
    : several ? "these games" : "this game";
  const builtFrom = pickedRounds
    ? plural(roundCount, "picked round")
    : `${plural(roundCount, "round")} of ${several ? "these games" : "this game"}`;
  const total = layer?.total;
  const unplaced = layer?.unplaced ?? 0;
  // What the count shown was counted for, from the answer's own filters: the side, the part and the rounds.
  const counted = (count: number, unit: NonNullable<typeof layer>["unit"]) => `${unitWord(count, unit)} on ${side}${part}`;
  let message: string | null = null;
  if (error) message = null;
  else if (state.answer.waitingForPicks) message = "Pick rounds in the round bar below.";
  else if (!data) message = loading ? "Counting where players were..." : null;
  else if (!layer) message = "Not recorded.";
  else if (total === null) message = `Not recorded: ${who} played no counted rounds on ${side} in ${scope}.`;
  else if (total === 0 && unplaced > 0) {
    message = `${who} ${shown.player ? "has" : "have"} ${counted(unplaced, layer.unit)} in ${scope}, ${placeNotRecorded(unplaced)}.`;
  } else if (total === 0) message = `${who} ${shown.player ? "has" : "have"} no ${layer.unit}${part} on ${side} in ${scope}.`;

  const notes = [
    data && leftOutNote(data.excluded_rounds, state.teamId ?? "", state.kind, several),
    layer?.unplaced && total ? `${unitWord(layer.unplaced, layer.unit)} had no recorded position, so ${layer.unplaced === 1 ? "it is" : "they are"} not drawn.` : null,
    state.droppedPlayer && `${state.droppedPlayer} is not in ${several ? "these games" : "this game"}, so the whole team is shown.`,
    data?.unassigned && state.kind !== "positions"
      ? `${plural(data.unassigned, "kill or death", "kills or deaths")} are on neither team's map, as the player's team was not recorded in that round.`
      : null,
  ].filter((note): note is string => Boolean(note));
  const places = layer && map ? busiestPlaces(layer.cells, cellSize, map.callouts, 3) : [];
  const showHeat = Boolean(layer?.total);
  // Games that cannot be counted together are refused. Asking again gives the same answer, so the way out is back.
  const refused = error instanceof ApiError && error.status === 422;
  const heatKey = pictureKey(data, state, String(Boolean(thin)));
  const heat = useMemo(() => showHeat && view
    ? <HeatSpots layerKey={heatKey} spots={spots} mask={art.image ? { href: art.image.src, rotation: view.rotation } : undefined} />
    : null, [showHeat, view, heatKey, spots, art.image]);

  return (
    <div className="heat-map" aria-busy={loading}>
      <p className="heat-key" role="status">
        {showHeat && layer && total
          ? <>{counted(total, layer.unit)} over {builtFrom}. Point at a bright area to see how many there.</>
          : <span aria-hidden="true">&nbsp;</span>}
        {stale && loading && <span className="heat-updating"> Updating...</span>}
      </p>
      {thin && showHeat && <p className="heat-thin">{thin}</p>}
      <div className="heat-board" ref={board} onPointerMove={point} onPointerLeave={() => setHover(null)}
        data-stale={stale || undefined}>
        {map && view ? (
          <MapView mapName={game.map} timeline={emptyTimeline} at={emptyTime} coachTeamId={coachTeamId} showPlayers={false}
            underlay={() => (
              <>
                {heat}
                {hover && hovered && <polygon className="heat-square" points={square(hover) ?? ""} />}
              </>
            )}>
            {children}
          </MapView>
        ) : <p className="heat-missing">{game.map ? `Map unavailable for ${game.map}.` : "Map name unavailable."}</p>}
        {message && <p className="heat-empty">{message}</p>}
        {error && (
          <div className="heat-empty" role="alert">
            <p>Could not count where players were. {error.message}</p>
            {refused
              ? state.otherGames.length > 0 && (
                <button type="button" className="heat-retry" onClick={() => state.setOtherGames([])}>Back to this game</button>
              )
              : <button type="button" className="heat-retry" onClick={state.retry}>Try again</button>}
          </div>
        )}
        {hover && hovered && layer && (
          <div className="heat-tip" style={{ left: hover.left, top: hover.top }} aria-hidden="true">
            {hoveredName && <b>Near {hoveredName}</b>}
            <span>{unitWord(hovered, layer.unit)}{part} in this square</span>
          </div>
        )}
      </div>
      <div className="heat-foot">
        {showHeat && (
          <p className="heat-legend" aria-hidden="true"><span>Less</span><i /><span>More</span></p>
        )}
        {data && footnotes[state.kind](data.rule.lead_seconds).map((line) => <p key={line}>{line}</p>)}
        {notes.map((note) => <p key={note} className="heat-note">{note}</p>)}
      </div>
      {showHeat && layer && total ? (
        <p className="sr-only">
          {`Heat map of ${who}: ${counted(total, layer.unit)} over ${builtFrom}. `}
          {`Busiest places: ${places.map((place) => `${place.name ? `near ${place.name}` : "a square"}, ${unitWord(place.count, layer.unit)}`).join("; ")}.`}
        </p>
      ) : null}
    </div>
  );
}
