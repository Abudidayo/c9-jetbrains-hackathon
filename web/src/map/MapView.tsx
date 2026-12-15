import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { AppearanceContext, iconScale } from "./appearance";
import { areaLabels, nameplate, playerMarkers, PORTRAIT_SIZE } from "./layout";
import { readFloor, travelCone } from "./floor";
import { glideMarkers } from "./glide";
import type { GlideState } from "./glide";
import { agentPortraitUrl, mapImageUrl, mapImagesEnabled } from "./mapImages";
import { agentDisplayName, getAgentByName, getMapByName } from "./catalog";
import { emptyFrame, indexRound } from "./frame";
import type { RoundFrame, Timeline } from "./frame";
import { playerName, weaponName } from "./playerDisplay";
import { MAP_SIZE, mapProjection } from "./projection";
import type { MapProjection } from "./projection";
import { SpikeIcon, SpikeGlyph } from "./SpikeIcon";
import { useMapImage } from "./useMapImage";
import { useScreenUnit } from "./useScreenUnit";
import "./map.css";

type Player = NonNullable<Timeline["players"]>[number];

// The area names are 15 map units tall and the players' names 19, as on the prototype's board. A smaller board keeps
// them 11 pixels on screen.
const LABEL_SIZE = 15;
const NAME_SIZE = 19;
const TEXT_MIN_PIXELS = 11;
export type MapLayer = (view: MapProjection) => ReactNode;
/** Where the map shows a player's icon now. It moves icons aside from the player's place (`anchor`) when they would
 *  overlap or cross its edge. */
export type PlayerIcon = { player: Player; anchor: { x: number; y: number }; x: number; y: number };

export type MapViewProps = {
  mapName: string | null;
  coachTeamId: string;
  showPlayers?: boolean;
  glide?: boolean;
  /** Marks above the map picture and below its area names (e.g. heat). */
  underlay?: MapLayer;
  /** Marks above the area names and below the players (e.g. who killed whom). It also gets the players' icons. */
  belowPlayers?: (view: MapProjection, icons: readonly PlayerIcon[]) => ReactNode;
  /** Marks above the players (e.g. a drawing or a cast). */
  children?: MapLayer;
  /** A line in the notices row above the map, before the map's own notices (e.g. a key to the marks). */
  notices?: ReactNode;
  /** Only this part of the board, in board units, drawn at the size it has (a snapshot of a box on the map). */
  region?: BoardBox;
} & (
  | { timeline: Timeline; at: string; frame?: never; hasSamples?: never }
  | { frame: RoundFrame; hasSamples: boolean; timeline?: never; at?: never }
);

/** A box on the board, in the board's units (0 to MAP_SIZE across). */
export interface BoardBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

function Portrait({ player, coach, carrier, x, y, size, broken, onError, onHover, onFocus }: {
  player: Player; coach: boolean; carrier: boolean; x: number; y: number; size: number;
  broken: boolean; onError: (url: string) => void;
  onHover: (id: string | null) => void; onFocus: (id: string | null) => void;
}) {
  const agent = agentDisplayName(player.agent);
  const url = agentPortraitUrl(player.agent);
  const label = [playerName(player.name), agent || "Unknown agent", weaponName(player.weapon),
    player.alive === false && "Dead", player.alive === null && "Unknown whether this player was alive",
    carrier && "Carrying the spike"].filter(Boolean).join(", ");
  return (
    <g transform={`translate(${x} ${y})`}>
      <foreignObject x={-size / 2} y={-size / 2} width={size} height={size} overflow="visible">
        <button type="button" className="map-player" aria-label={label}
          data-team={coach ? "coach" : "opponent"} data-dead={player.alive === false}
          onPointerEnter={() => onHover(player.player_id)} onPointerLeave={() => onHover(null)}
          onPointerMove={() => onHover(player.player_id)}
          onFocus={() => onFocus(player.player_id)} onBlur={() => onFocus(null)}>
          {url && !broken
            ? <img src={url} alt="" draggable={false} referrerPolicy="no-referrer" onError={() => onError(url)} />
            : <span aria-hidden="true">{(agent || "?").slice(0, 2)}</span>}
          {carrier && <span className="map-carrier" aria-hidden="true"><SpikeIcon /></span>}
        </button>
      </foreignObject>
    </g>
  );
}

export function MapView({ mapName, timeline, at, frame, hasSamples, coachTeamId, showPlayers = true,
  glide = false, underlay, belowPlayers, children, notices, region }: MapViewProps) {
  const { icons, iconBackground, nameplates, areaNames, viewFrom, travelCones } = useContext(AppearanceContext);
  const size = PORTRAIT_SIZE * iconScale[icons];
  const map = getMapByName(mapName);
  const view = useMemo(() => map && mapProjection(map, viewFrom), [map, viewFrom]);
  const art = useMapImage(mapImageUrl(mapName));
  const floor = useMemo(() => showPlayers && travelCones && art.image ? readFloor(art.image) : null,
    [showPlayers, travelCones, art.image]);
  const board = useRef<SVGSVGElement>(null);
  const rotation = view?.rotation;
  const previousRotation = useRef(rotation);
  useLayoutEffect(() => {
    const from = previousRotation.current;
    previousRotation.current = rotation;
    if (from === undefined || rotation === undefined || from === rotation || region
      || window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return;
    // The new projection has already turned all layers together. Animate from the old orientation.
    const animation = board.current?.animate?.([{ transform: "rotate(-180deg)" }, { transform: "rotate(0)" }],
      { duration: 340, easing: "cubic-bezier(.2,.75,.25,1)" });
    return () => animation?.cancel();
  }, [rotation, region]);
  const unit = useScreenUnit(board);
  const labels = useMemo(() => map && view && <g className="map-areas"
    style={{ "--map-label-size": `${Math.max(LABEL_SIZE, TEXT_MIN_PIXELS * unit)}px` } as CSSProperties}>
    {areaLabels(map.callouts, view.project).map(({ name, x, y }) =>
      <text key={`${name}-${x}-${y}`} x={x} y={y}>{name}</text>)}
  </g>, [map, view, unit]);
  const nameSize = Math.max(NAME_SIZE, TEXT_MIN_PIXELS * unit);
  const frameAt = useMemo(() => timeline && indexRound(timeline), [timeline]);
  const { players, spike, movingTo } = frame ?? (at && frameAt ? frameAt(at) : emptyFrame);
  const [interaction, setInteraction] = useState<{ hover: string | null; focus: string | null; last: "hover" | "focus" }>(
    { hover: null, focus: null, last: "hover" },
  );
  function interact(source: "hover" | "focus", id: string | null) {
    setInteraction(previous => {
      const last = id === null ? previous.last : source;
      return previous[source] === id && previous.last === last ? previous : { ...previous, [source]: id, last };
    });
  }
  const [failedPortraits, setFailedPortraits] = useState<ReadonlySet<string>>(() => new Set());
  const selectedId = interaction[interaction.last] ?? interaction.hover ?? interaction.focus;
  const selected = players.find(player => player.player_id === selectedId && player.position);

  const markers = showPlayers && view ? playerMarkers(players, view.project, size) : [];
  const previousGlide = useRef<GlideState | null>(null);
  const ease = glide && !window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  // Playback derives its placement from real time and the last committed frame.
  // eslint-disable-next-line react-hooks/refs, react-hooks/purity
  const { shown, state } = glideMarkers(markers, previousGlide.current, performance.now(), ease, size, view?.rotation);
  useLayoutEffect(() => {
    // The clock must start at commit, which can be later than render.
    // eslint-disable-next-line react-hooks/purity
    previousGlide.current = { ...state, time: performance.now() };
  });
  const portraitMissing = markers.some(({ player }) => {
    const url = agentPortraitUrl(player.agent);
    return getAgentByName(player.agent) && (!url || failedPortraits.has(url));
  });
  const mapMissing = Boolean(map) && art.status === "failed" && mapImagesEnabled();
  const artMissing = mapMissing || portraitMissing;
  useEffect(() => {
    if (artMissing) console.info("To install game art, run npm run fetch:assets from the web folder.");
  }, [artMissing]);
  if (!map || !view) return <p className="map-missing">{mapName ? `Map unavailable for ${mapName}.` : "Map name unavailable."}</p>;

  const missing = players.filter(player => !player.position).map(player => playerName(player.name));
  const carrier = spike.kind === "carried"
    ? players.find(player => player.player_id === spike.playerId && player.alive !== false)
    : undefined;
  const spikePoint = (spike.kind === "planted" || spike.kind === "dropped") && spike.actorPosition
    ? view.project(spike.actorPosition) : null;
  let spikeLabel: string | undefined;
  switch (spike.kind) {
    case "planted": spikeLabel = spikePoint ? "Spike planted" : "Spike planted - spot unknown"; break;
    case "dropped": spikeLabel = spikePoint ? "Spike dropped at player" : "Spike dropped - spot unknown"; break;
    case "defused": spikeLabel = "Spike defused"; break;
    case "exploded": spikeLabel = "Spike exploded"; break;
    case "unknown": spikeLabel = "Spike carrier unknown"; break;
    case "carried":
      if (!carrier?.position) {
        spikeLabel = carrier ? `${playerName(carrier.name)} has the spike - location unknown` : "Spike carrier unknown";
      }
      break;
  }

  return (
    <figure className="map-view" aria-label={`${map.name} round map`} data-icon-background={iconBackground}>
      <svg ref={board} className="map-board"
        viewBox={region ? `${region.x} ${region.y} ${region.width} ${region.height}` : `0 0 ${MAP_SIZE} ${MAP_SIZE}`}
        style={region ? { aspectRatio: `${region.width} / ${region.height}` } : undefined}
        preserveAspectRatio="xMidYMid meet" role="group" aria-label={`${map.name} map`}>
        {art.image && <image href={art.image.src} width={MAP_SIZE} height={MAP_SIZE} className="map-art"
          transform={`rotate(${view.rotation} ${MAP_SIZE / 2} ${MAP_SIZE / 2})`} />}
        {underlay?.(view)}
        {shown.map(({ player, anchor, x, y }) => {
          const destination = movingTo?.get(player.player_id);
          if (!destination || !player.alive) return null;
          const target = view.project(destination);
          const angle = Math.atan2(target.y - anchor.y, target.x - anchor.x);
          const team = player.team_id === coachTeamId ? "coach" : "opponent";
          return <g className="map-motion" key={player.player_id} fill={`var(--color-team-${team})`}
            aria-hidden="true">
            {floor && <polygon points={travelCone(anchor, angle, floor, view.rotation)} opacity=".19" />}
            <path transform={`translate(${x} ${y}) rotate(${angle * 180 / Math.PI}) translate(${size / 2 + 3} 0)`}
              d="M-1 -7L10 0L-1 7Z" stroke="var(--color-canvas)" strokeWidth="1.5" />
          </g>;
        })}
        {areaNames && labels}
        {belowPlayers?.(view, shown)}
        {shown.map(({ player, x, y }) =>
          <Portrait key={player.player_id} player={player} x={x} y={y} size={size}
            coach={player.team_id === coachTeamId} carrier={carrier?.player_id === player.player_id}
            broken={failedPortraits.has(agentPortraitUrl(player.agent) ?? "")}
            onError={url => setFailedPortraits(previous => new Set([...previous, url]))}
            onHover={id => interact("hover", id)} onFocus={id => interact("focus", id)} />)}
        {/* Each portrait's button already says the name. */}
        {nameplates && <g className="map-names" aria-hidden="true" fontSize={nameSize}>
          {shown.map(({ player, x, y }) => {
            const name = playerName(player.name);
            return <text key={player.player_id} {...nameplate(name, { x, y }, size, nameSize)}
              data-dead={player.alive === false}>{name}</text>;
          })}
        </g>}
        {children?.(view)}
        {showPlayers && spikePoint && <g className="map-spike" data-state={spike.kind}
          transform={`translate(${spikePoint.x} ${spikePoint.y})`} role="img"
          aria-label={spike.kind === "planted" ? "Planter position at plant" : "Player position at drop"}>
          {spike.kind === "planted" && <circle className="map-plant-wave" r="23" />}
          <g transform="scale(1.6) translate(-12 -12)">
            <SpikeGlyph planted={spike.kind === "planted"} />
          </g>
        </g>}
      </svg>
      {showPlayers && selected && <div className="map-tip" role="tooltip">
        <strong>{playerName(selected.name)}</strong><span>{agentDisplayName(selected.agent) ?? "Unknown agent"}</span>
        <small>{weaponName(selected.weapon)}</small>
        {movingTo?.has(selected.player_id) && <small>Arrow shows movement. Aim unavailable.</small>}
        {selected.alive === false && <small>Dead</small>}
        {selected.alive === null && <small>Unknown whether this player was alive</small>}
        {carrier && carrier.player_id === selected.player_id && <small>Carrying the spike</small>}
      </div>}
      <figcaption className="map-notices">
        {notices}
        {showPlayers && floor && movingTo && <span>Travel estimate · Aim unknown</span>}
        {mapMissing && <span>Map picture not installed yet.</span>}
        {portraitMissing && <span>Agent portraits not installed yet.</span>}
        {showPlayers && players.length === 0 && <span>{(hasSamples ?? Boolean(timeline?.players?.length))
          ? "No player positions yet." : "No player positions for this round."}</span>}
        {showPlayers && missing.length > 0 && <span>No position for {missing.join(", ")}</span>}
        {showPlayers && spikeLabel && <span className={spike.kind === "planted" ? "map-planted" : undefined}>
          {spike.kind === "planted" && <SpikeIcon planted />}{spikeLabel}
        </span>}
      </figcaption>
    </figure>
  );
}
