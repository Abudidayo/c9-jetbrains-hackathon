import { useContext, useMemo, useRef, useState, type PointerEvent } from "react";
import { LoadingPlaceholder } from "../../LoadingPlaceholder";
import { ApiError } from "../../api/client";
import type { components } from "../../api/schema";
import { getMapByName, mapImageUrl, MapView, type MapLayer } from "../../map";
import { AppearanceContext } from "../../map/appearance";
import { mapProjection, type MapProjection } from "../../map/projection";
import { useMapImage } from "../../map/useMapImage";
import { onFloor, readFloor } from "../../map/floor";
import { snapshotPart } from "../snapshot/snapshotParts";
import { busiestPlaces, busiestText, heatAt, heatStyle, plural, thinPicture, unitWord, type HeatKind } from "./heatDrawing";
import { HeatSpots } from "./HeatSpots";
import { drawnSpots, heatMapWords, partWords, pictureKey, shownOf } from "./shown";
import type { HeatmapState } from "./useHeatmapState";
import "./heatmap.css";

type Game = components["schemas"]["Game"];
type HeatStats = components["schemas"]["HeatStats"];

type Death = components["schemas"]["HeatDeath"];

function DeathRow({ death, games }: { death: Death; games: string[] }) {
  const seconds = death.seconds_from_drop;
  const time = seconds === null ? "Time unknown"
    : seconds < 0 ? `${-seconds}s before drop` : `${seconds}s after drop`;
  const player = (name: string | null, agent: string | null) =>
    name && agent ? `${name} (${agent})` : name || agent || "Unknown player";
  return (
    <div className="heat-death">
      <b>{player(death.victim, death.victim_agent)}</b>
      {death.label === "selfkill" ? " · Self-kill"
        : ` · ${death.label === "teamkill" ? "Teamkill by" : "Killed by"} ${player(death.killer, death.killer_agent)}`}
      <span>
        {games.length > 1 && `Game ${games.indexOf(death.game_id) + 1} · `}
        Round {death.round_number} · {time} · {partWords[death.part]}
      </span>
    </div>
  );
}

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

/**
 * The legend and the notes under the heat: how to read it, what it is built from and what it leaves out. A snapshot of
 * them is drawn by the same code.
 */
export function HeatFoot({ data, kind, drawHeat, places, notes }: {
  data: HeatStats | null; kind: HeatKind; drawHeat: boolean;
  /** The busiest places in words, when the heat can't be drawn. */
  places: string | null; notes: string[];
}) {
  return (
    <>
      {drawHeat && (
        <p className="heat-legend" aria-hidden="true"><span>Less</span><i /><span>More</span></p>
      )}
      {places && <p className="heat-places" aria-hidden="true">{`Busiest places: ${places}.`}</p>}
      {data && footnotes[kind](data.rule.lead_seconds).map((line) => <p key={line}>{line}</p>)}
      {notes.map((note) => <p key={note} className="heat-note">{note}</p>)}
    </>
  );
}

/** The Heatmap's map: the heat of the team or player picked in the side panel, what it is built from, and its limits. */
export function HeatmapMap({ game, state, coachTeamId, children }: HeatmapMapProps) {
  const { data, stale, loading, error } = state.answer;
  const map = getMapByName(game.map);
  const { viewFrom } = useContext(AppearanceContext);
  const view = useMemo(() => map && mapProjection(map, viewFrom), [map, viewFrom]);
  // Heat is drawn only on the map picture, kept to its floor. With no picture there is no floor to keep it to, so no
  // heat is drawn, and the counts and busiest places are written out instead (DECISIONS D-035).
  const art = useMapImage(mapImageUrl(game.map));
  const pictureMissing = art.status === "failed";
  // Where the floor is, from the same picture that keeps the heat to the floor.
  const floor = useMemo(() => art.image ? readFloor(art.image) : null, [art.image]);
  const board = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ cell_x: number; cell_y: number; left: number; top: number; below: boolean; x: number; y: number; view: MapProjection } | null>(null);

  const { teamId, playerId, kind } = state;
  const shown = useMemo(() => shownOf(data, { teamId, playerId, kind }, game.teams),
    [data, teamId, playerId, kind, game.teams]);
  const { layer, roundCount, who } = shown;
  const cellSize = data?.grid.cell_size ?? 400;
  // Every label says what the answer drawn was counted for, from its own filters: while the answer for new filters is
  // on its way the one drawn is for the old filters, and it must not be named by the new ones.
  const words = heatMapWords({ data, shown, teamId: state.teamId, kind: state.kind, side: state.side });
  const { part, builtFrom } = words;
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
  // Turning the map moves every square away from the pointer.
  const hovered = hover && hover.view === view && counts.get(`${hover.cell_x},${hover.cell_y}`);
  const deaths = useMemo(() => {
    if (!hover || !view || !hovered || kind !== "deaths") return [];
    return (data?.death_details ?? [])
      .filter(d => d.team_id === teamId && (playerId === null || d.victim_id === playerId)
        && d.cell_x === hover.cell_x && d.cell_y === hover.cell_y)
      .map(death => {
        const { x, y } = view.project(death.position);
        return { death, x, y, distance: Math.hypot(x - hover.x, y - hover.y) };
      })
      .sort((a, b) => a.distance - b.distance);
  }, [data, hover, hovered, kind, playerId, teamId, view]);
  const hoveredName = hover && map
    ? busiestPlaces([{ ...hover, count: 0 }], cellSize, map.callouts, 1)[0]?.name
    : null;

  // Point at the heat: the counted square whose drawn glow is under the pointer, the nearest one where glows overlap.
  // Off the floor no heat is drawn, so nothing is answered there. Its tip sits over the square, so moving within one
  // glow changes nothing on screen.
  function point(event: PointerEvent<HTMLDivElement>) {
    const svg = board.current?.querySelector<SVGSVGElement>(".map-board");
    const screen = svg?.getScreenCTM?.();
    if (!svg || !screen || !view || !art.image || !layer?.cells.length) return setHover(null);
    const local = new DOMPoint(event.clientX, event.clientY).matrixTransform(screen.inverse());
    if (!onFloor(local, floor, view.rotation)) return setHover(null);
    const cell = heatAt({ x: local.x, y: local.y }, layer.cells, cellSize, view.project, heatStyle[kind].radius * cellSide);
    if (!cell) return setHover(null);
    setHover((previous) => {
      if (kind !== "deaths" && previous?.view === view && previous.cell_x === cell.cell_x && previous.cell_y === cell.cell_y) return previous;
      const centre = view.project({ x: (cell.cell_x + 0.5) * cellSize, y: (cell.cell_y + 0.5) * cellSize });
      const box = board.current!.getBoundingClientRect();
      const below = event.clientY < box.top + box.height / 2;
      const at = new DOMPoint(centre.x, centre.y + (below ? 1 : -1) * cellSide / 2).matrixTransform(screen);
      return { cell_x: cell.cell_x, cell_y: cell.cell_y, left: at.x - box.left, top: at.y - box.top,
        below, x: local.x, y: local.y, view };
    });
  }

  const square = (cell: { cell_x: number; cell_y: number }) => view && [[0, 0], [1, 0], [1, 1], [0, 1]]
    .map(([dx, dy]) => view.project({ x: (cell.cell_x + dx) * cellSize, y: (cell.cell_y + dy) * cellSize }))
    .map(({ x, y }) => `${x},${y}`).join(" ");

  const total = layer?.total;
  const message = error ? null
    : state.answer.waitingForPicks ? "Pick rounds in the round bar below."
      : data ? words.empty : null;
  const showHeat = Boolean(layer?.total);
  const drawHeat = showHeat && Boolean(art.image);

  const notes = [
    ...words.notes,
    state.droppedPlayer && `${state.droppedPlayer} is not in ${words.several ? "these games" : "this game"}, so the whole team is shown.`,
  ].filter((note): note is string => Boolean(note));
  const placesText = busiestText(layer, map ?? null, cellSize);
  // Games that cannot be counted together are refused. Asking again gives the same answer, so the way out is back.
  const refused = error instanceof ApiError && error.status === 422;
  const heatKey = pictureKey(data, state, String(Boolean(thin)));
  // The key above the map and the notes under it are one part for the camera, once there is an answer to explain.
  const notesPart = data ? snapshotPart({ part: "heat_notes", name: who }, "Heatmap: key and notes") : {};
  const heat = useMemo(() => showHeat && view && art.image
    ? <HeatSpots key={view.rotation} layerKey={heatKey} spots={spots} mask={{ href: art.image.src, rotation: view.rotation }} />
    : null, [showHeat, view, heatKey, spots, art.image]);

  return (
    <div className="heat-map" aria-busy={loading}>
      <p className="heat-key" role="status" {...notesPart}>
        {showHeat && layer && total
          ? <>{words.key}{drawHeat && " Point at a bright area to see how many there."}</>
          : <span aria-hidden="true">&nbsp;</span>}
        {stale && loading && <span className="heat-updating"> Updating...</span>}
      </p>
      {thin && showHeat && <p className="heat-thin" {...notesPart}>{thin}</p>}
      <div className="heat-board" ref={board} onPointerMove={point} onPointerLeave={() => setHover(null)}
        data-stale={stale || undefined}>
        {map && view ? (
          <MapView mapName={game.map} timeline={emptyTimeline} at={emptyTime} coachTeamId={coachTeamId} showPlayers={false}
            underlay={() => (
              <>
                {heat}
                {hover && hovered && <polygon className="heat-square" points={square(hover) ?? ""} />}
                {deaths.map(({ x, y }, i) => (
                  <circle key={i} className="heat-death-point" cx={x} cy={y} r={i === 0 ? 5 : 3} />
                ))}
              </>
            )}>
            {children}
          </MapView>
        ) : <p className="heat-missing">{game.map ? `Map unavailable for ${game.map}.` : "Map name unavailable."}</p>}
        {!data && loading && <LoadingPlaceholder variant="line" className="heat-empty heat-counting" label="Counting where players were..." />}
        {message && <p className="heat-empty">{message}</p>}
        {!message && !error && showHeat && pictureMissing && <p className="heat-empty">Heat needs the map picture.</p>}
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
          <div className="heat-tip" data-below={hover.below || undefined}
            style={{ left: `clamp(min(160px, 50%), ${hover.left}px, max(50%, 100% - 160px))`, top: hover.top }}
            aria-hidden="true">
            {hoveredName && <b>Near {hoveredName}</b>}
            <span>{unitWord(hovered, layer.unit)}{part} in this square, over {builtFrom}</span>
            {data && deaths.slice(0, 3).map(({ death }, i) => <DeathRow key={i} death={death} games={data.game_ids} />)}
            {deaths.length > 3 && <span>Showing the 3 nearest to the pointer</span>}
          </div>
        )}
      </div>
      <div className="heat-foot" {...notesPart}>
        <HeatFoot data={data} kind={state.kind} drawHeat={drawHeat} notes={notes}
          places={showHeat && pictureMissing && layer ? placesText : null} />
      </div>
      {showHeat && layer && total ? (
        <p className="sr-only">
          {`Heat map of ${who}: ${words.key} `}
          {`Busiest places: ${placesText}.`}
        </p>
      ) : null}
    </div>
  );
}
