import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { calloutDisplayName } from "./callouts";
import { getAgentByName, getMapByName } from "./catalog";
import { indexRound } from "./frame";
import type { Timeline } from "./frame";
import type { Side } from "./orientation";
import { MAP_SIZE, mapProjection } from "./projection";
import type { GamePoint } from "./types";
import { useMapImage } from "./useMapImage";
import "./map.css";

type Player = NonNullable<Timeline["players"]>[number];
export type MapLayer = (view: { project: (point: GamePoint) => { x: number; y: number } }) => ReactNode;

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
}

function playerName(player: Player) {
  return player.name?.trim() || "Name unavailable";
}

function agentName(player: Player) {
  return getAgentByName(player.agent)?.name ?? (player.agent?.trim() || "Agent unavailable");
}

function Portrait({ player, coach, carrier, x, y, onHover, onFocus }: {
  player: Player; coach: boolean; carrier: boolean; x: number; y: number;
  onHover: (id: string | null) => void; onFocus: (id: string | null) => void;
}) {
  const agent = getAgentByName(player.agent);
  const [broken, setBroken] = useState<string>();
  const url = agent?.iconUrl;
  const label = [playerName(player), agentName(player), "Weapon unavailable",
    player.alive === false && "Dead", player.alive === null && "Alive status unavailable",
    carrier && "Carrying the spike"].filter(Boolean).join(", ");
  return (
    <g transform={`translate(${x} ${y})`}>
      <foreignObject x="-24" y="-24" width="48" height="48" overflow="visible">
        <button type="button" className="map-player" aria-label={label}
          data-team={coach ? "coach" : "opponent"} data-dead={player.alive === false}
          onPointerEnter={() => onHover(player.player_id)} onPointerLeave={() => onHover(null)}
          onFocus={() => onFocus(player.player_id)} onBlur={() => onFocus(null)}>
          {url && url !== broken
            ? <img src={url} alt="" draggable={false} referrerPolicy="no-referrer" onError={() => setBroken(url)} />
            : <span aria-hidden="true">{(agent?.name || player.agent || "?").slice(0, 2)}</span>}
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
  underlay, children }: MapViewProps) {
  const map = getMapByName(mapName);
  const view = useMemo(() => map && mapProjection(map, side), [map, side]);
  const art = useMapImage(map);
  const frameAt = useMemo(() => indexRound(timeline), [timeline]);
  const { players, spike } = frameAt(at);
  const [hover, setHover] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const selected = players.find(player => player.player_id === (hover ?? focus) && player.position);
  if (!map || !view) return <p className="map-missing">{mapName ? `Map unavailable for ${mapName}.` : "Map name unavailable."}</p>;

  const missing = players.filter(player => !player.position).map(playerName);
  const carrier = spike.kind === "carried"
    ? players.find(player => player.player_id === spike.playerId && player.alive !== false)
    : undefined;
  let spikeLabel: string | undefined;
  switch (spike.kind) {
    case "planted": spikeLabel = "Spike planted - position unavailable"; break;
    case "dropped": spikeLabel = "Spike dropped - position unavailable"; break;
    case "defused": spikeLabel = "Spike defused"; break;
    case "exploded": spikeLabel = "Spike exploded"; break;
    case "unknown": spikeLabel = "Spike carrier unavailable"; break;
    case "carried":
      if (!carrier?.position) {
        spikeLabel = carrier ? `${playerName(carrier)} has the spike - position unavailable` : "Spike carrier unavailable";
      }
      break;
  }

  return (
    <figure className="map-view" aria-label={`${map.name} round map`}>
      <svg className="map-board" viewBox={`0 0 ${MAP_SIZE} ${MAP_SIZE}`} preserveAspectRatio="xMidYMid meet"
        role="group" aria-label={`${map.name} map`}>
        {art.image && <image href={art.image.src} width={MAP_SIZE} height={MAP_SIZE} className="map-art"
          transform={`rotate(${view.rotation} ${MAP_SIZE / 2} ${MAP_SIZE / 2})`} />}
        {underlay?.(view)}
        <g className="map-areas">
          {map.callouts.map(callout => {
            const name = calloutDisplayName(callout);
            return <text key={`${name}-${callout.x}-${callout.y}`} {...view.project(callout)}
              className={callout.region === "Site" ? "map-site" : undefined}>{name}</text>;
          })}
        </g>
        {showPlayers && players.map(player => player.position &&
          <Portrait key={player.player_id} player={player} {...view.project(player.position)}
            coach={player.team_id === coachTeamId} carrier={Boolean(carrier && carrier.player_id === player.player_id)}
            onHover={setHover} onFocus={setFocus} />)}
        {children?.(view)}
      </svg>
      {showPlayers && selected && <div className="map-tip" role="tooltip">
        <strong>{playerName(selected)}</strong><span>{agentName(selected)}</span>
        <small>Weapon unavailable</small>
        {selected.alive === false && <small>Dead</small>}
        {selected.alive === null && <small>Alive status unavailable</small>}
        {carrier && carrier.player_id === selected.player_id && <small>Carrying the spike</small>}
      </div>}
      <figcaption className="map-notices">
        {art.status === "failed" && <span>Map picture unavailable</span>}
        {showPlayers && players.length === 0 && <span>{timeline.missing.players || "No player positions recorded by this time."}</span>}
        {showPlayers && missing.length > 0 && <span>Position unavailable for {missing.join(", ")}</span>}
        {showPlayers && spikeLabel && <span className={spike.kind === "planted" ? "map-planted" : undefined}>
          {spike.kind === "planted" && <SpikeIcon />}{spikeLabel}
        </span>}
      </figcaption>
    </figure>
  );
}
