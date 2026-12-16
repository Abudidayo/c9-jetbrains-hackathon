import { useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { AppearanceContext, iconScale } from "./appearance";
import { areaLabels, nameplate, playerMarkers, PORTRAIT_SIZE } from "./layout";
import { mainAreas } from "./callouts";
import { readFloor, travelCone } from "./floor";
import type { Floor } from "./floor";
import { glideMarkers, slideMarkers } from "./glide";
import type { GlideState, SlideState } from "./glide";
import { agentPortraitUrl, mapImageUrl, mapImagesEnabled } from "./mapImages";
import { agentDisplayName, getAgentByName, getMapByName } from "./catalog";
import { emptyFrame, indexRound } from "./frame";
import type { PlayerMotion, RoundFrame, Timeline } from "./frame";
import { RUN_SPEED, TRAIL_SECONDS, TRAIL_SPOTS } from "./movement";
import type { Movement } from "./movement";
import { playerName, weaponName } from "./playerDisplay";
import { MAP_SIZE, mapProjection } from "./projection";
import type { MapProjection } from "./projection";
import { SpikeIcon, SpikeGlyph } from "./SpikeIcon";
import { useMapImage } from "./useMapImage";
import { useScreenUnit } from "./useScreenUnit";
import "./map.css";

type Player = NonNullable<Timeline["players"]>[number];

// The area names are 15 map units tall and the players' names 19, as on the prototype's board. A smaller board keeps
// a name 11 pixels on screen and an area name 9, as small as the board draws them.
const LABEL_SIZE = 15;
const NAME_SIZE = 19;
const TEXT_MIN_PIXELS = 11;
const LABEL_MIN_PIXELS = 9;
// Smooth: a travel cone is this faint at a run, and fainter as the player slows, so it fades in and out.
const CONE_OPACITY = .19;
const CONE_FULL_SPEED = RUN_SPEED / 2;
// Routes: the ring around a player grows for this many seconds without a new recorded place, by one icon size.
const RING_SECONDS = 8;
const TRAIL_OPACITY = .55;
// Recorded spots: a trail place whose age is not recorded is drawn steady at this share of its opacity, never fading.
const UNTIMED_FADE = .5;

function present(notes: ReactNode[]): ReactNode[] {
  return notes.filter((note) => note !== false && note !== undefined && note !== null && note !== "");
}

const movementNotices: Record<Movement, string> = {
  smooth: "Movement between recorded spots is estimated",
  recorded: "Players shown at their last recorded spot",
  routes: "Rings grow while a player's last recorded spot gets older",
};

/** The way a heading in the game's radians points on the board, which can be turned or mirrored. */
function boardAngle(project: MapProjection["project"], position: { x: number; y: number }, heading: number) {
  const from = project(position);
  const to = project({ x: position.x + Math.cos(heading) * 100, y: position.y + Math.sin(heading) * 100 });
  return Math.atan2(to.y - from.y, to.x - from.x);
}

const points = (list: { x: number; y: number }[]) => list.map(({ x, y }) => `${x},${y}`).join(" ");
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
  /** How the caller's own marks are drawn, kept with the map's explanations behind the info marker. */
  explanations?: ReactNode[];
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

function Portrait({ player, coach, carrier, uncertain, x, y, size, broken, onError, onHover, onFocus }: {
  player: Player; coach: boolean; carrier: boolean; uncertain: boolean; x: number; y: number; size: number;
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
          data-team={coach ? "coach" : "opponent"} data-dead={player.alive === false} data-uncertain={uncertain}
          onPointerEnter={() => onHover(player.player_id)} onPointerLeave={() => onHover(null)}
          onPointerMove={() => onHover(player.player_id)}
          onFocus={() => onFocus(player.player_id)} onBlur={() => onFocus(null)}>
          {player.alive === false
            ? <svg className="map-death" viewBox="0 0 24 24" aria-hidden="true" strokeLinecap="round">
                <path d="M6 6L18 18M18 6L6 18" stroke="var(--color-canvas)" strokeWidth="5" />
                <path d="M6 6L18 18M18 6L6 18" stroke="currentColor" strokeWidth="3" />
              </svg>
            : url && !broken
            ? <img src={url} alt="" draggable={false} referrerPolicy="no-referrer" onError={() => onError(url)} />
            : <span aria-hidden="true">{(agent || "?").slice(0, 2)}</span>}
          {carrier && <span className="map-carrier" aria-hidden="true"><SpikeIcon /></span>}
        </button>
      </foreignObject>
    </g>
  );
}

/** Smooth: a travel cone while they move. Recorded spots: a fading trail of their last
 *  few places. Routes: their way this round, and a ring that grows while their last recorded place gets older. */
function PlayerMovement({ movement, motion, player, team, anchor, x, y, size, view, floor }: {
  movement: Movement; motion: PlayerMotion; player: Player; team: "coach" | "opponent";
  anchor: { x: number; y: number }; x: number; y: number; size: number; view: MapProjection; floor: Floor | null;
}) {
  const colour = `var(--color-team-${team})`;
  if (movement === "smooth") {
    if (!floor || motion.uncertain || motion.heading === null || player.alive !== true || !player.position) return null;
    const cone = CONE_OPACITY * Math.min(1, motion.speed / CONE_FULL_SPEED);
    if (cone <= .005) return null;
    const angle = boardAngle(view.project, player.position, motion.heading);
    return <polygon className="map-motion" fill={colour} aria-hidden="true"
      points={travelCone(anchor, angle, floor, view.rotation)} opacity={cone} />;
  }
  const trail = motion.trail.map(spot => ({ ...view.project(spot.position), age: spot.age, time: spot.time }));
  const route = [...trail, anchor];
  if (movement === "recorded") {
    return (
      <g className="map-trail" fill={colour} stroke={colour} aria-hidden="true" data-dead={player.alive === false}>
        {trail.map((spot, index) => {
          const newer = route[index + 1];
          // Fainter the longer ago the player left it, and the more places have been recorded since. A player can come
          // back to a place, so its time, not where it is, tells the marks apart.
          const rank = trail.length - 1 - index;
          const fade = spot.age === null ? UNTIMED_FADE : 1 - spot.age / TRAIL_SECONDS;
          const opacity = TRAIL_OPACITY * fade * (TRAIL_SPOTS - rank) / TRAIL_SPOTS;
          return (
            <g key={spot.time} opacity={Math.max(0, opacity)}>
              <line x1={spot.x} y1={spot.y} x2={newer.x} y2={newer.y} />
              <circle cx={spot.x} cy={spot.y} r="3.5" />
            </g>
          );
        })}
      </g>
    );
  }
  // A last place whose time is not recorded has no age to grow a ring by, so it gets none.
  const grown = Math.min(1, (motion.since ?? 0) / RING_SECONDS);
  const ring = player.alive === true && motion.since !== null ? size / 2 + 4 + size * grown : null;
  return (
    <g className="map-route" aria-hidden="true" data-dead={player.alive === false}>
      {trail.length > 0 && <polyline points={points(route)} stroke={colour} />}
      {ring !== null && <circle className="map-reach" cx={x} cy={y} r={ring} fill={colour} stroke={colour}
        style={{ "--reach": `${ring}px` } as CSSProperties} fillOpacity={.16 - .1 * grown} strokeOpacity={.5 - .3 * grown} />}
    </g>
  );
}

/**
 * The map's static explanations behind a small info marker at the end of the key line: how the map draws what it
 * shows, such as what the cones or rings mean. Hover, focus or a click opens the card; Escape or leaving closes it. The button is described by the notes, so a screen reader hears them without opening the card.
 */
function MapNotes({ children }: { children: ReactNode[] }) {
  const id = useId();
  const [open, setOpen] = useState<false | "hover" | "click">(false);
  const mouse = (event: { pointerType: string }) => event.pointerType === "mouse";
  return (
    <span className="map-notes"
      onPointerEnter={(event) => mouse(event) && !open && setOpen("hover")}
      onPointerLeave={(event) => mouse(event) && open === "hover" && setOpen(false)}
      onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && setOpen(false)}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.stopPropagation();
          setOpen(false);
        }
      }}>
      <button type="button" className="map-notes-button" aria-label="Map notes" aria-describedby={id}
        aria-expanded={Boolean(open)} onClick={() => setOpen(open === "click" ? false : "click")}
        onFocus={(event) => event.currentTarget.matches(":focus-visible") && setOpen((now) => now || "hover")}>
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
          <path d="M8 7v4.2M8 4.6v.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>
      <span id={id} role="tooltip" className="map-notes-card" data-open={open || undefined}>
        {children.map((note, index) => <span key={index} className="map-note">{note}</span>)}
      </span>
    </span>
  );
}

// An icon drawn further than this from its player's place, in map units, gets a leader back to the place.
const LEADER_AFTER = 4;

/**
 * A small dot on each true place whose icon is drawn away from it, to keep icons apart or inside the map, and a thin
 * line from the dot to the edge of the icon. The same in every movement style and in snapshot pictures.
 */
function Leaders({ icons, size }: { icons: PlayerIcon[]; size: number }) {
  return (
    <g className="map-leaders" aria-hidden="true">
      {icons.map(({ player, anchor, x, y }) => {
        const gap = Math.hypot(x - anchor.x, y - anchor.y);
        if (gap <= LEADER_AFTER) return null;
        // Stop at the icon's edge, or draw only the dot when the place is under the icon.
        const reach = Math.max(0, gap - size / 2) / gap;
        return (
          <g key={player.player_id} data-dead={player.alive === false}>
            <line x1={anchor.x} y1={anchor.y} x2={anchor.x + (x - anchor.x) * reach} y2={anchor.y + (y - anchor.y) * reach} />
            <circle cx={anchor.x} cy={anchor.y} r="3" />
          </g>
        );
      })}
    </g>
  );
}

/** What the map knows of a living player's movement, for the tooltip. */
function MotionTip({ movement, player, motion }: { movement: Movement; player: Player; motion?: PlayerMotion }) {
  if (!motion || player.alive !== true) return null;
  if (movement !== "smooth") {
    if (motion.since === null) return <small>Last recorded spot: time not recorded</small>;
    const since = motion.since < 1 ? "less than 1 s" : `${Math.floor(motion.since)} s`;
    return <small>Last recorded spot: {since} ago</small>;
  }
  return motion.uncertain
    ? <small>Way to the next recorded spot unknown: too far for a run, or its time is not exact.</small>
    : null;
}

export function MapView({ mapName, timeline, at, frame, hasSamples, coachTeamId, showPlayers = true,
  glide = false, underlay, belowPlayers, children, notices, explanations: drawn = [], region }: MapViewProps) {
  const { icons, iconBackground, nameplates, areaNames, viewFrom, travelCones, movement: chosen } =
    useContext(AppearanceContext);
  const size = PORTRAIT_SIZE * iconScale[icons];
  const map = getMapByName(mapName);
  const view = useMemo(() => map && mapProjection(map, viewFrom), [map, viewFrom]);
  const art = useMapImage(mapImageUrl(mapName));
  // The frame says which movement style it was worked out for. A map given only the round works it out for the coach's.
  const movement = frame ? frame.movement ?? "smooth" : chosen;
  const floor = useMemo(() => showPlayers && travelCones && movement === "smooth" && art.image ? readFloor(art.image) : null,
    [showPlayers, travelCones, movement, art.image]);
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
  const labelSize = Math.max(LABEL_SIZE, LABEL_MIN_PIXELS * unit);
  const labels = useMemo(() => map && view && <g className="map-areas"
    style={{ "--map-label-size": `${labelSize}px` } as CSSProperties}>
    {areaLabels(mainAreas(map), view.project, labelSize).map(({ name, x, y }) =>
      <text key={name} x={x} y={y}>{name}</text>)}
  </g>, [map, view, labelSize]);
  const nameSize = Math.max(NAME_SIZE, TEXT_MIN_PIXELS * unit);
  const frameAt = useMemo(() => timeline && indexRound(timeline), [timeline]);
  const { players, spike, motion } = frame ?? (at && frameAt ? frameAt(at, chosen) : emptyFrame);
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
  const previousSlide = useRef<SlideState | null>(null);
  const ease = glide && !window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  // Playback derives its placement from real time and the last committed frame. Smooth moves the players itself and
  // only eases crowded icons aside. The other styles slide each player to a newly recorded place.
  // eslint-disable-next-line react-hooks/purity
  const now = performance.now();
  const smooth = movement === "smooth";
  // eslint-disable-next-line react-hooks/refs
  const glided = smooth ? glideMarkers(markers, previousGlide.current, now, ease, size, view?.rotation) : null;
  // eslint-disable-next-line react-hooks/refs
  const slid = smooth ? null : slideMarkers(markers, previousSlide.current, now, ease, size, view?.rotation);
  const shown = glided?.shown ?? slid!.shown;
  useLayoutEffect(() => {
    // The clock must start at commit, which can be later than render.
    // eslint-disable-next-line react-hooks/purity
    previousGlide.current = glided && { ...glided.state, time: performance.now() };
    previousSlide.current = slid && slid.state;
  });
  const portraitMissing = markers.some(({ player }) => {
    if (player.alive === false) return false;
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

  // The map's notes about itself. What is estimated, missing or not installed is always on the line. Only the static
  // explanations of how the map draws things wait behind the marker when a key shares the line.
  const explanations = present([
    showPlayers && players.length > 0 && movement !== "smooth" && movementNotices[movement],
    showPlayers && floor && "Cones show the way of travel, not aim",
    ...drawn,
  ]);
  const ownNotes = present([
    showPlayers && players.length > 0 && movement === "smooth" && movementNotices.smooth,
    mapMissing && "Map picture not installed yet.",
    portraitMissing && "Agent portraits not installed yet.",
    showPlayers && players.length === 0 && ((hasSamples ?? Boolean(timeline?.players?.length))
      ? "No player positions yet." : "No player positions for this round."),
    showPlayers && missing.length > 0 && `No position for ${missing.join(", ")}`,
    showPlayers && spikeLabel && <span className={spike.kind === "planted" ? "map-planted" : undefined}>
      {spike.kind === "planted" && <SpikeIcon planted />}{spikeLabel}
    </span>,
  ]);

  return (
    <figure className="map-view" aria-label={`${map.name} round map`} data-icon-background={iconBackground}
      data-movement={movement} data-glide={ease}>
      <svg ref={board} className="map-board"
        viewBox={region ? `${region.x} ${region.y} ${region.width} ${region.height}` : `0 0 ${MAP_SIZE} ${MAP_SIZE}`}
        style={region ? { aspectRatio: `${region.width} / ${region.height}` } : undefined}
        preserveAspectRatio="xMidYMid meet" role="group" aria-label={`${map.name} map`}>
        {art.image && <image href={art.image.src} width={MAP_SIZE} height={MAP_SIZE} className="map-art"
          transform={`rotate(${view.rotation} ${MAP_SIZE / 2} ${MAP_SIZE / 2})`} />}
        {underlay?.(view)}
        {shown.map(({ player, anchor, x, y }) => {
          const look = motion?.get(player.player_id);
          if (!look) return null;
          const team = player.team_id === coachTeamId ? "coach" : "opponent";
          return <PlayerMovement key={player.player_id} movement={movement} motion={look} player={player} team={team}
            anchor={anchor} x={x} y={y} size={size} view={view} floor={floor} />;
        })}
        {areaNames && labels}
        {belowPlayers?.(view, shown)}
        {shown.map(({ player, x, y }) =>
          <Portrait key={player.player_id} player={player} x={x} y={y} size={size}
            coach={player.team_id === coachTeamId} carrier={carrier?.player_id === player.player_id}
            uncertain={player.alive === true && Boolean(motion?.get(player.player_id)?.uncertain)}
            broken={failedPortraits.has(agentPortraitUrl(player.agent) ?? "")}
            onError={url => setFailedPortraits(previous => new Set([...previous, url]))}
            onHover={id => interact("hover", id)} onFocus={id => interact("focus", id)} />)}
        {/* Each portrait's button already says the name. */}
        {nameplates && <g className="map-names" aria-hidden="true" fontSize={nameSize}>
          {shown.map(({ player, x, y }) => {
            if (player.alive === false) return null;
            const name = playerName(player.name);
            return <text key={player.player_id} {...nameplate(name, { x, y }, size, nameSize)}>{name}</text>;
          })}
        </g>}
        {children?.(view)}
        <Leaders icons={shown} size={size} />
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
        <MotionTip movement={movement} player={selected} motion={motion?.get(selected.player_id)} />
        {selected.alive === false && <small>Dead</small>}
        {selected.alive === null && <small>Unknown whether this player was alive</small>}
        {carrier && carrier.player_id === selected.player_id && <small>Carrying the spike</small>}
      </div>}
      <figcaption className="map-notices">
        {notices}
        {/* With a key, the notes follow it in smaller type and wrap to a second line when they don't fit; the static
            explanations sit behind an info marker. */}
        {notices ? <>
          {ownNotes.map((note, index) => <span key={index} className="map-note-inline">{note}</span>)}
          {explanations.length > 0 && <MapNotes>{explanations}</MapNotes>}
        </> : [...ownNotes, ...explanations].map((note, index) => <span key={index}>{note}</span>)}
      </figcaption>
    </figure>
  );
}
