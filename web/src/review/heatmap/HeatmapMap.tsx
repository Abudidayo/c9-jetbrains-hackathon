import { useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { LoadingPlaceholder } from "../../LoadingPlaceholder";
import { ApiError, listGames } from "../../api/client";
import type { components } from "../../api/schema";
import { useApi } from "../../api/useApi";
import { getMapByName, mapImageUrl, MapView, type MapLayer } from "../../map";
import { AppearanceContext } from "../../map/appearance";
import { mapProjection, type MapProjection } from "../../map/projection";
import { useMapImage } from "../../map/useMapImage";
import { onFloor, readFloor } from "../../map/floor";
import { AtScale } from "../../map/AtScale";
import { inSight, markScale, MapZoomContext } from "../../map/zoom";
import { snapshotPart } from "../snapshot/snapshotParts";
import {
  busiestPlaces, busiestText, heatAt, heatGradient, heatStyle, heatTone, plural, thinPicture, unitWord, type HeatKind, type HeatTone,
} from "./heatDrawing";
import { gameName } from "./gameName";
import { HeatSpots } from "./HeatSpots";
import { drawnSpots, heatMapWords, partWords, pictureKey, shownOf } from "./shown";
import type { HeatmapState } from "./useHeatmapState";
import "./heatmap.css";

type Game = components["schemas"]["Game"];
type HeatStats = components["schemas"]["HeatStats"];

type Death = components["schemas"]["HeatDeath"];

/** `game` names the death's game when the heat is built from several, the way the games picker lists it. */
function DeathRow({ death, game }: { death: Death; game: string | null }) {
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
        {game && `${game} · `}
        Round {death.round_number} · {time} · {partWords[death.part]}
      </span>
    </div>
  );
}

const emptyTimeline: components["schemas"]["Timeline"] = { game_id: "", round_number: 0, players: [], events: [], missing: {}, alive: [], star_uses: [] };
const emptyTime = "1970-01-01T00:00:00Z";

interface HeatmapMapProps {
  game: Game;
  state: HeatmapState;
  coachTeamId: string;
  /** The coach's drawings, above the heat. */
  children?: MapLayer;
}

/** What the heat is built from, in a few words, with the whole of it on hover. */
const footnotes = {
  positions: (lead: number) => ({
    short: "Recorded moments only",
    long: "Positions are known only when something happened (an ability, damage, a spike plant), so this shows where "
      // Where each living player stands when counting starts is their first moment (service/scouter/heatmap.py).
      + `players were at those moments. Counts from ${plural(lead, "second")} before the barriers drop, starting where each player stood then.`,
  }),
  kills: () => ({ short: "Where the killer was last recorded", long: "Each kill is drawn where the killer was last recorded, at or before the kill." }),
  deaths: () => ({
    short: "Where they were last recorded",
    long: "Each death is drawn where the player who died was last recorded, at or before the death. Teamkills and self-kills count as deaths.",
  }),
};

/**
 * The legend and the notes under the heat: how to read it, what it is built from and what it leaves out. A snapshot of
 * them is drawn by the same code.
 */
export function HeatFoot({ data, kind, tone, drawHeat, places, notes }: {
  data: HeatStats | null; kind: HeatKind; tone: HeatTone; drawHeat: boolean;
  /** The busiest places in words, when the heat can't be drawn. */
  places: string | null; notes: string[];
}) {
  return (
    <>
      {drawHeat && (
        <p className="heat-legend" aria-hidden="true">
          <span>Less</span><i style={{ backgroundImage: heatGradient(tone) }} /><span>More</span>
        </p>
      )}
      {places && <p className="heat-places" aria-hidden="true">{`Busiest places: ${places}.`}</p>}
      {data && <Footnote {...footnotes[kind](data.rule.lead_seconds)} />}
      {notes.map((note) => <p key={note} className="heat-note">{note}</p>)}
    </>
  );
}

function Footnote({ short, long }: { short: string; long: string }) {
  return <p title={long}><span aria-hidden="true">{short}</span><span className="sr-only">{long}</span></p>;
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
  // Details opened with a tap or from the keyboard stay open until Escape, another square or leaving the square.
  const [pinned, setPinned] = useState<"tap" | "key" | null>(null);
  const press = useRef<{ x: number; y: number } | null>(null);
  const tipId = useId();
  // Zooming moves every square away from where its details were opened, so they close; pointing opens them again.
  const zoom = useContext(MapZoomContext);
  useEffect(() => zoom?.subscribe(() => {
    setHover(null);
    setPinned(null);
  }), [zoom]);

  const { teamId, playerId, kind } = state;
  // Details are for the picture they were opened on. Another one starts with none open.
  const picture = JSON.stringify([teamId, playerId, kind, state.side, state.part, state.picking, state.picked,
    state.otherGames]);
  const [openedOn, setOpenedOn] = useState(picture);
  if (openedOn !== picture) {
    setOpenedOn(picture);
    setHover(null);
    setPinned(null);
  }
  const shown = useMemo(() => shownOf(data, { teamId, playerId, kind }, game.teams),
    [data, teamId, playerId, kind, game.teams]);
  const { layer, who } = shown;
  // The size of a square comes with the answer. With no answer there is nothing to draw or point at.
  const cellSize = data?.grid.cell_size ?? null;
  // Every label says what the answer drawn was counted for, from its own filters: while the answer for new filters is
  // on its way the one drawn is for the old filters, and it must not be named by the new ones.
  const words = heatMapWords({ data, shown, teamId: state.teamId, kind: state.kind, side: state.side });
  const { part, builtFrom } = words;
  const thin = layer ? thinPicture(layer.counted_over.round_count, layer.total, layer.unit) : null;

  const cellSide = useMemo(() => {
    if (!view || cellSize === null) return 0;
    const origin = view.project({ x: 0, y: 0 });
    const edge = view.project({ x: cellSize, y: 0 });
    return Math.hypot(edge.x - origin.x, edge.y - origin.y);
  }, [view, cellSize]);
  // The heat only changes with the answer and what is shown, not with the pointer, so it is worked out once for each.
  const spots = useMemo(() => view && cellSize !== null ? drawnSpots(layer, kind, cellSize, view.project, cellSide, { thin: Boolean(thin) }).spots : [],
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
  const hoveredName = hover && map && cellSize !== null
    ? busiestPlaces([{ ...hover, count: 0 }], cellSize, map.callouts, 1)[0]?.name
    : null;
  // Deaths from added games are named as the games picker lists them, by date and opponent.
  const severalGames = Boolean(data && data.game_ids.length > 1);
  const library = useApi(useCallback((signal: AbortSignal) =>
    severalGames && kind === "deaths" ? listGames(signal) : Promise.resolve(null), [severalGames, kind]));
  const deathGame = (death: Death) => {
    if (!severalGames) return null;
    if (death.game_id === game.id) return "This game";
    const other = library.data?.games.find(item => item.id === death.game_id);
    return other ? gameName(other, death.team_id) : library.loading ? "Another game" : "Game unavailable";
  };
  // The squares of deaths a keyboard can reach, busiest first.
  const deathSquares = kind === "deaths" && view && art.image && layer
    ? [...layer.cells].filter(cell => cell.count > 0).sort((a, b) => b.count - a.count)
    : [];

  const screenOf = () => board.current?.querySelector<SVGSVGElement>(".map-board")?.getScreenCTM?.() ?? null;

  /** Opens the tip over a square. `local` is the point on the map the nearest deaths are counted from. */
  function open(cell: { cell_x: number; cell_y: number }, local: { x: number; y: number }, clientY: number, screen: DOMMatrix) {
    if (!view || cellSize === null) return;
    setHover((previous) => {
      if (kind !== "deaths" && previous?.view === view && previous.cell_x === cell.cell_x && previous.cell_y === cell.cell_y) return previous;
      const centre = view.project({ x: (cell.cell_x + 0.5) * cellSize, y: (cell.cell_y + 0.5) * cellSize });
      const box = board.current!.getBoundingClientRect();
      const below = clientY < box.top + box.height / 2;
      const at = new DOMPoint(centre.x, centre.y + (below ? 1 : -1) * cellSide / 2).matrixTransform(screen);
      return { cell_x: cell.cell_x, cell_y: cell.cell_y, left: at.x - box.left, top: at.y - box.top,
        below, x: local.x, y: local.y, view };
    });
  }

  function close() {
    setHover(null);
    setPinned(null);
  }

  // Open details were placed on the map at the size it had, so they close when a turned phone or a window of another
  // size changes it.
  const opened = hover !== null;
  useEffect(() => {
    const element = board.current;
    if (!opened || !element || typeof ResizeObserver === "undefined") return;
    const { clientWidth, clientHeight } = element;
    const observer = new ResizeObserver(() => {
      if (element.clientWidth !== clientWidth || element.clientHeight !== clientHeight) close();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [opened]);

  // Details opened by the pointer have no focus to take Escape, so the page listens for it while they are open.
  useEffect(() => {
    if (!opened) return;
    const dismiss = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Used: a note open beside the map stays, for the next Escape.
      event.preventDefault();
      close();
    };
    document.addEventListener("keydown", dismiss);
    return () => document.removeEventListener("keydown", dismiss);
  }, [opened]);

  // Point at the heat: the counted square whose drawn glow is under the pointer, the nearest one where glows overlap.
  // Off the floor no heat is drawn, so nothing is answered there. Its tip sits over the square, so moving within one
  // glow changes nothing on screen.
  function point(event: PointerEvent<HTMLDivElement>, how: "tap" | null = null) {
    const screen = screenOf();
    if (!screen || !view || cellSize === null || !art.image || !layer?.cells.length) return close();
    const local = new DOMPoint(event.clientX, event.clientY).matrixTransform(screen.inverse());
    if (!onFloor(local, floor, view.rotation)) return close();
    const cell = heatAt({ x: local.x, y: local.y }, layer.cells, cellSize, view.project, heatStyle[kind].radius * cellSide);
    if (!cell) return close();
    open(cell, local, event.clientY, screen);
    setPinned(how);
  }

  // A tap has no hover, so it opens the square tapped. A drag that moves the finger is not a tap.
  function tap(event: PointerEvent<HTMLDivElement>) {
    const start = press.current;
    press.current = null;
    if (event.pointerType === "mouse" || !start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) return;
    point(event, "tap");
  }

  // From the keyboard, each marked square of deaths is a button that opens the same details as pointing at it.
  function openFromKeys(event: KeyboardEvent<SVGPolygonElement>, cell: { cell_x: number; cell_y: number }) {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    const screen = screenOf();
    if (!screen || !view || cellSize === null) return;
    const centre = view.project({ x: (cell.cell_x + 0.5) * cellSize, y: (cell.cell_y + 0.5) * cellSize });
    open(cell, centre, new DOMPoint(centre.x, centre.y).matrixTransform(screen).y, screen);
    setPinned("key");
  }

  const square = (cell: { cell_x: number; cell_y: number }) => view && cellSize !== null ? [[0, 0], [1, 0], [1, 1], [0, 1]]
    .map(([dx, dy]) => view.project({ x: (cell.cell_x + dx) * cellSize, y: (cell.cell_y + dy) * cellSize }))
    .map(({ x, y }) => `${x},${y}`).join(" ") : null;
  /** The middle of a square of the map on the board. Squares are drawn only on a map with a view and a square size. */
  const middle = (cell: { cell_x: number; cell_y: number }) =>
    view!.project({ x: (cell.cell_x + .5) * cellSize!, y: (cell.cell_y + .5) * cellSize! });

  const total = layer?.total;
  const message = error ? null
    : state.answer.waitingForPicks ? "No rounds picked"
      : data ? words.empty : null;
  const showHeat = Boolean(layer?.total);
  const drawHeat = showHeat && Boolean(art.image);

  const notes = [
    ...words.notes,
    state.droppedPlayer && `${state.droppedPlayer} not in ${words.several ? "these games" : "this game"}: whole team shown`,
  ].filter((note): note is string => Boolean(note));
  const placesText = cellSize === null ? "" : busiestText(layer, map ?? null, cellSize);
  // Games that cannot be counted together are refused. Asking again gives the same answer, so the way out is back.
  const refused = error instanceof ApiError && error.status === 422;
  const heatKey = pictureKey(data, state, String(Boolean(thin)));
  // The key above the map and the notes under it are one part for the camera, once there is an answer to explain.
  const notesPart = data ? snapshotPart({ part: "heat_notes", name: who }, "Heatmap: key and notes") : {};
  const tone = heatTone(!teamId ? undefined : teamId === coachTeamId ? "coach" : "opponent");
  const heat = useMemo(() => showHeat && view && art.image
    ? <HeatSpots key={view.rotation} layerKey={heatKey} spots={spots} tone={tone}
      mask={{ href: art.image.src, rotation: view.rotation }} />
    : null, [showHeat, view, heatKey, spots, art.image, tone]);

  return (
    <div className="heat-map" aria-busy={loading}>
      <p className="heat-key" role="status" {...notesPart}>
        {showHeat && layer && total
          // The board adds "click it for the rounds": here a click opens nothing more, so that clause is left out.
          ? words.key
          : <span aria-hidden="true">&nbsp;</span>}
        {stale && loading && <span className="heat-updating"> Updating...</span>}
      </p>
      {thin && showHeat && <p className="heat-thin" {...notesPart}>{thin}</p>}
      <div className="heat-board" ref={board} data-stale={stale || undefined}
        onPointerMove={(event) => { if (event.pointerType === "mouse" || !pinned) point(event); }}
        onPointerDown={(event) => { press.current = { x: event.clientX, y: event.clientY }; }}
        onPointerUp={tap}
        onPointerLeave={() => { if (!pinned) setHover(null); }}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !hover) return;
          event.stopPropagation();
          close();
        }}>
        {map && view ? (
          <MapView mapName={game.map} timeline={emptyTimeline} at={emptyTime} coachTeamId={coachTeamId} showPlayers={false}
            underlay={() => (
              <>
                {heat}
                {hover && hovered && <polygon className="heat-square" points={square(hover) ?? ""} />}
                {deathSquares.length > 0 && layer && (
                  <AtScale>{scale => <g className="heat-targets">
                    {deathSquares.map(cell => {
                      const opened = Boolean(hover && hovered && pinned === "key"
                        && hover.cell_x === cell.cell_x && hover.cell_y === cell.cell_y);
                      const near = map && cellSize !== null && busiestPlaces([cell], cellSize, map.callouts, 1)[0]?.name;
                      return (
                        <polygon key={`${cell.cell_x},${cell.cell_y}`} className="heat-target" points={square(cell) ?? ""}
                          tabIndex={inSight(scale, middle(cell)) ? 0 : -1} role="button" aria-expanded={opened}
                          aria-controls={opened ? tipId : undefined} aria-describedby={opened ? tipId : undefined}
                          aria-label={`${unitWord(cell.count, layer.unit)} in this square${near ? `, near ${near}` : ""}. Show who died`}
                          onKeyDown={event => openFromKeys(event, cell)}
                          onBlur={() => { if (opened) close(); }} />
                      );
                    })}
                  </g>}</AtScale>
                )}
                {deaths.map(({ x, y }, i) => (
                  <circle key={i} className="heat-death-point" cx={x} cy={y}
                    r={(i === 0 ? 5 : 3) * markScale(zoom?.get().zoom ?? 1)} />
                ))}
              </>
            )}>
            {children}
          </MapView>
        ) : <p className="heat-missing">{game.map ? `No map of ${game.map}` : "Map not recorded"}</p>}
        {!data && loading && <LoadingPlaceholder variant="line" className="heat-empty heat-counting" label="Counting where players were..." />}
        {message && <p className="heat-empty">{message}</p>}
        {!message && !error && showHeat && pictureMissing && <p className="heat-empty">Heat needs the map picture</p>}
        {error && (
          <div className="heat-empty" role="alert">
            <p className="form-error">Heat map didn't load. {error.message}</p>
            {refused
              ? state.otherGames.length > 0 && (
                <button type="button" className="button-quiet button-small heat-retry" onClick={() => state.setOtherGames([])}>Back to this game</button>
              )
              : <button type="button" className="button-quiet button-small heat-retry" onClick={state.retry}>Try again</button>}
          </div>
        )}
        {hover && hovered && layer && (
          <div className="heat-tip popup-surface" id={tipId} data-below={hover.below || undefined}
            style={{ left: `clamp(min(160px, 50%), ${hover.left}px, max(50%, 100% - 160px))`, top: hover.top }}
            aria-hidden={pinned ? undefined : true}>
            {hoveredName && <b>Near {hoveredName}</b>}
            <span>{unitWord(hovered, layer.unit)}{part} in this square, over {builtFrom}</span>
            {deaths.slice(0, 3).map(({ death }, i) => <DeathRow key={i} death={death} game={deathGame(death)} />)}
            {deaths.length > 3 && <span>3 nearest shown</span>}
          </div>
        )}
      </div>
      {/* Until the first answer comes, its legend and note keep their room, so the map doesn't move when they arrive. */}
      {!data && loading ? (
        <div className="heat-foot" data-waiting aria-hidden="true">
          <p className="heat-legend"><span>Less</span><i /><span>More</span></p>
          <p>{footnotes[state.kind](0).short}</p>
        </div>
      ) : (
        <div className="heat-foot" {...notesPart}>
          <HeatFoot data={data} kind={state.kind} tone={tone} drawHeat={drawHeat} notes={notes}
            places={showHeat && pictureMissing && layer ? placesText : null} />
        </div>
      )}
      {showHeat && layer && total ? (
        <p className="sr-only">
          {`Heat map of ${who}: ${words.key}. `}
          {placesText && `Busiest places: ${placesText}.`}
        </p>
      ) : null}
    </div>
  );
}
