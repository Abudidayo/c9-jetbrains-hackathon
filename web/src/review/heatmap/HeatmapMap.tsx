import { useMemo, useRef, useState, type PointerEvent } from "react";
import type { components } from "../../api/schema";
import { getMapByName, mapImageUrl, MapView, type MapLayer } from "../../map";
import { mapProjection } from "../../map/projection";
import { useMapImage } from "../../map/useMapImage";
import { busiestPlaces, cellAt, leftOutNote, plural, thinPicture, unitWord } from "./heatDrawing";
import { HeatSpots } from "./HeatSpots";
import { drawnSpots, pictureKey, shownOf, sideWords } from "./shown";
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
    "Positions are known only when something happened (an ability, damage, a spike plant), so this shows where players were at those moments.",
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
  const board = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ cell_x: number; cell_y: number; left: number; top: number } | null>(null);

  const { teamId, playerId, kind } = state;
  const shown = useMemo(() => shownOf(data, { teamId, playerId, kind }, game.teams),
    [data, teamId, playerId, kind, game.teams]);
  const { layer, roundCount, who } = shown;
  const cellSize = data?.grid.cell_size ?? 400;
  const side = sideWords[state.side];
  const several = (data?.game_ids.length ?? 1) > 1;
  const thin = layer ? thinPicture(roundCount, layer.total, layer.unit) : null;

  // The heat only changes with the answer and what is shown, not with the pointer, so it is worked out once for each.
  const spots = useMemo(() => {
    if (!view) return [];
    const origin = view.project({ x: 0, y: 0 });
    const edge = view.project({ x: cellSize, y: 0 });
    const cellSide = Math.hypot(edge.x - origin.x, edge.y - origin.y);
    return drawnSpots(layer, kind, cellSize, view.project, cellSide, { thin: Boolean(thin) }).spots;
  }, [view, layer, kind, cellSize, thin]);
  const counts = useMemo(() => new Map(layer?.cells.map((cell) => [`${cell.cell_x},${cell.cell_y}`, cell.count])), [layer]);
  const hovered = hover && counts.get(`${hover.cell_x},${hover.cell_y}`);
  const hoveredName = hover && map
    ? busiestPlaces([{ ...hover, count: 0 }], cellSize, map.callouts, 1)[0]?.name
    : null;

  // Point at a square: the pointer's spot on the map, back through the projection to the square the service counted.
  function point(event: PointerEvent<HTMLDivElement>) {
    const svg = board.current?.querySelector<SVGSVGElement>(".map-board");
    const matrix = svg?.getScreenCTM?.()?.inverse();
    if (!svg || !matrix || !view || !layer?.cells.length) return setHover(null);
    const local = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix);
    const cell = cellAt(view.unproject({ x: local.x, y: local.y }), cellSize);
    const box = board.current!.getBoundingClientRect();
    const next = { ...cell, left: event.clientX - box.left, top: event.clientY - box.top };
    setHover(counts.has(`${cell.cell_x},${cell.cell_y}`) ? next : null);
  }

  const square = (cell: { cell_x: number; cell_y: number }) => view && [[0, 0], [1, 0], [1, 1], [0, 1]]
    .map(([dx, dy]) => view.project({ x: (cell.cell_x + dx) * cellSize, y: (cell.cell_y + dy) * cellSize }))
    .map(({ x, y }) => `${x},${y}`).join(" ");

  const scope = state.picking
    ? state.picked.length === 1 ? `round ${state.picked[0]}` : `the picked rounds`
    : several ? "these games" : "this game";
  const builtFrom = state.picking
    ? plural(roundCount, "picked round")
    : `${plural(roundCount, "round")} of ${several ? "these games" : "this game"}`;
  const total = layer?.total;
  let message: string | null = null;
  if (error) message = null;
  else if (state.picking && state.picked.length === 0) message = "Pick rounds in the round bar below.";
  else if (!data) message = loading ? "Counting where players were..." : null;
  else if (!layer) message = "Not recorded.";
  else if (total === null) message = `Not recorded: ${who} played no counted rounds on ${side} in ${scope}.`;
  else if (total === 0) message = `${who} ${shown.player ? "has" : "have"} no ${layer.unit} on ${side} in ${scope}.`;

  const notes = [
    data && leftOutNote(data.excluded_rounds, state.teamId ?? "", state.kind, several),
    layer?.unplaced ? `${unitWord(layer.unplaced, layer.unit)} had no recorded position, so ${layer.unplaced === 1 ? "it is" : "they are"} not drawn.` : null,
    data?.unassigned && state.kind !== "positions"
      ? `${plural(data.unassigned, "kill or death", "kills or deaths")} are on neither team's map, as the player's team was not recorded in that round.`
      : null,
  ].filter((note): note is string => Boolean(note));
  const places = layer && map ? busiestPlaces(layer.cells, cellSize, map.callouts, 3) : [];
  const showHeat = Boolean(layer?.total) && !(state.picking && state.picked.length === 0);

  return (
    <div className="heat-map" aria-busy={loading}>
      <p className="heat-key" role="status">
        {showHeat && layer && total
          ? <>{unitWord(total, layer.unit)} over {builtFrom}. Point at a bright area to see how many there.</>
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
                {showHeat && <HeatSpots layerKey={pictureKey(data, state, String(Boolean(thin)))} spots={spots}
                  mask={art.image ? { href: art.image.src, rotation: view.rotation } : undefined} />}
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
            <button type="button" className="heat-retry" onClick={state.retry}>Try again</button>
          </div>
        )}
        {hover && hovered && layer && (
          <div className="heat-tip" style={{ left: hover.left, top: hover.top }} aria-hidden="true">
            {hoveredName && <b>Near {hoveredName}</b>}
            <span>{unitWord(hovered, layer.unit)} in this square</span>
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
          {`Heat map of ${who} on ${side}: ${unitWord(total, layer.unit)} over ${builtFrom}. `}
          {`Busiest places: ${places.map((place) => `${place.name ? `near ${place.name}` : "a square"}, ${unitWord(place.count, layer.unit)}`).join("; ")}.`}
        </p>
      ) : null}
    </div>
  );
}
