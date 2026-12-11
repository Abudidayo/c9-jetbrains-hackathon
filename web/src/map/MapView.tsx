import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { areaLabels, playerMarkers, PORTRAIT_SIZE } from "./layout";
import { agentPortraitUrl, mapImageUrl, mapImagesEnabled } from "./mapImages";
import { agentDisplayName, getAgentByName, getMapByName } from "./catalog";
import { indexRound } from "./frame";
import type { Timeline } from "./frame";
import type { Side } from "./orientation";
import { MAP_SIZE, mapProjection } from "./projection";
import type { MapProjection } from "./projection";
import { useMapImage } from "./useMapImage";
import { useScreenUnit } from "./useScreenUnit";
import "./map.css";

type Player = NonNullable<Timeline["players"]>[number];

// The area names are 15 map units tall, as on the prototype's board. A smaller board keeps them 11 pixels on screen.
const LABEL_SIZE = 15;
const LABEL_MIN_PIXELS = 11;
export type MapLayer = (view: MapProjection) => ReactNode;

export interface MapViewProps {
  mapName: string | null;
  timeline: Timeline;
  /** An ISO timestamp on the round's clock. */
  at: string;
  coachTeamId: string;
  side?: Side;
  showPlayers?: boolean;
  /** Marks above the map picture and below its area names (e.g. heat). */
  underlay?: MapLayer;
  /** Marks above the players (e.g. a drawing or a cast). */
  children?: MapLayer;
  /** A line in the notices row above the map, before the map's own notices (e.g. a key to the marks). */
  notices?: ReactNode;
  /** Only this part of the board, in board units, drawn at the size it has (a snapshot of a box on the map). */
  region?: BoardBox;
}

/** A box on the board, in the board's units (0 to MAP_SIZE across). */
export interface BoardBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

function playerName(player: Player) {
  return player.name?.trim() || "Unknown player";
}

function Portrait({ player, coach, carrier, x, y, broken, onError, onHover, onFocus }: {
  player: Player; coach: boolean; carrier: boolean; x: number; y: number;
  broken: boolean; onError: (url: string) => void;
  onHover: (id: string | null) => void; onFocus: (id: string | null) => void;
}) {
  const agent = agentDisplayName(player.agent);
  const url = agentPortraitUrl(player.agent);
  const label = [playerName(player), agent || "Unknown agent", "Weapon unavailable",
    player.alive === false && "Dead", player.alive === null && "Unknown whether this player was alive",
    carrier && "Carrying the spike"].filter(Boolean).join(", ");
  return (
    <g transform={`translate(${x} ${y})`}>
      <foreignObject x={-PORTRAIT_SIZE / 2} y={-PORTRAIT_SIZE / 2}
        width={PORTRAIT_SIZE} height={PORTRAIT_SIZE} overflow="visible">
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

function SpikeIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
    <path d="M9 2h6v4H9zM6 7h12l2 3-2 9-6 4-6-4-2-9z" />
    <path d="m8 10 4 7 4-7" fill="none" stroke="var(--color-canvas)" strokeWidth="2" />
  </svg>;
}

export function MapView({ mapName, timeline, at, coachTeamId, side = "attacker", showPlayers = true,
  underlay, children, notices, region }: MapViewProps) {
  const map = getMapByName(mapName);
  const view = useMemo(() => map && mapProjection(map, side), [map, side]);
  const art = useMapImage(mapImageUrl(mapName));
  const board = useRef<SVGSVGElement>(null);
  const unit = useScreenUnit(board);
  const labels = useMemo(() => map && view ? areaLabels(map.callouts, view.project) : [], [map, view]);
  const frameAt = useMemo(() => indexRound(timeline), [timeline]);
  const { players, spike } = frameAt(at);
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

  const markers = showPlayers && view ? playerMarkers(players, view.project) : [];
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

  const missing = players.filter(player => !player.position).map(playerName);
  const carrier = spike.kind === "carried"
    ? players.find(player => player.player_id === spike.playerId && player.alive !== false)
    : undefined;
  let spikeLabel: string | undefined;
  switch (spike.kind) {
    case "planted": spikeLabel = "Spike planted - spot unknown"; break;
    case "dropped": spikeLabel = "Spike dropped - spot unknown"; break;
    case "defused": spikeLabel = "Spike defused"; break;
    case "exploded": spikeLabel = "Spike exploded"; break;
    case "unknown": spikeLabel = "Spike carrier unknown"; break;
    case "carried":
      if (!carrier?.position) {
        spikeLabel = carrier ? `${playerName(carrier)} has the spike - location unknown` : "Spike carrier unknown";
      }
      break;
  }

  return (
    <figure className="map-view" aria-label={`${map.name} round map`}>
      <svg ref={board} className="map-board"
        viewBox={region ? `${region.x} ${region.y} ${region.width} ${region.height}` : `0 0 ${MAP_SIZE} ${MAP_SIZE}`}
        style={region ? { aspectRatio: `${region.width} / ${region.height}` } : undefined}
        preserveAspectRatio="xMidYMid meet" role="group" aria-label={`${map.name} map`}>
        {art.image && <image href={art.image.src} width={MAP_SIZE} height={MAP_SIZE} className="map-art"
          transform={`rotate(${view.rotation} ${MAP_SIZE / 2} ${MAP_SIZE / 2})`} />}
        {underlay?.(view)}
        <g className="map-areas"
          style={{ "--map-label-size": `${Math.max(LABEL_SIZE, LABEL_MIN_PIXELS * unit)}px` } as CSSProperties}>
          {labels.map(({ name, x, y }) => <text key={`${name}-${x}-${y}`} x={x} y={y}>{name}</text>)}
        </g>
        {markers.map(({ player, x, y }) =>
          <Portrait key={player.player_id} player={player} x={x} y={y}
            coach={player.team_id === coachTeamId} carrier={carrier?.player_id === player.player_id}
            broken={failedPortraits.has(agentPortraitUrl(player.agent) ?? "")}
            onError={url => setFailedPortraits(previous => new Set([...previous, url]))}
            onHover={id => interact("hover", id)} onFocus={id => interact("focus", id)} />)}
        {children?.(view)}
        <g className="map-leaders" aria-hidden="true">
          {markers.map(({ player, anchor, x, y }) => (anchor.x !== x || anchor.y !== y) &&
            <g key={player.player_id}>
              <line x1={anchor.x} y1={anchor.y} x2={x} y2={y}
                strokeDasharray={`${Math.hypot(x - anchor.x, y - anchor.y) - PORTRAIT_SIZE / 2} ${PORTRAIT_SIZE}`} />
              <circle cx={anchor.x} cy={anchor.y} r="3" />
            </g>)}
        </g>
      </svg>
      {showPlayers && selected && <div className="map-tip" role="tooltip">
        <strong>{playerName(selected)}</strong><span>{agentDisplayName(selected.agent) ?? "Unknown agent"}</span>
        <small>Weapon unavailable</small>
        {selected.alive === false && <small>Dead</small>}
        {selected.alive === null && <small>Unknown whether this player was alive</small>}
        {carrier && carrier.player_id === selected.player_id && <small>Carrying the spike</small>}
      </div>}
      <figcaption className="map-notices">
        {notices}
        {mapMissing && <span>Map picture not installed yet.</span>}
        {portraitMissing && <span>Agent portraits not installed yet.</span>}
        {showPlayers && players.length === 0 && <span>{timeline.players?.length ? "No player positions yet." : "No player positions for this round."}</span>}
        {showPlayers && missing.length > 0 && <span>No position for {missing.join(", ")}</span>}
        {showPlayers && spikeLabel && <span className={spike.kind === "planted" ? "map-planted" : undefined}>
          {spike.kind === "planted" && <SpikeIcon />}{spikeLabel}
        </span>}
      </figcaption>
    </figure>
  );
}
