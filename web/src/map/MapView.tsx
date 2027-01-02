import { useContext, useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode, RefObject } from "react";
import { createPortal } from "react-dom";
import { AppearanceContext, iconScale } from "./appearance";
import { areaLabels, placePlayerNames, playerMarkers, PORTRAIT_SIZE } from "./layout";
import { namedAreas } from "./callouts";
import { readFloor, travelCone } from "./floor";
import type { Floor } from "./floor";
import { keyList, keySamples } from "./keySamples";
import { MapKeyItems, type MapKeyEntry } from "./MapKey";
import { slideMarkers } from "./glide";
import type { SlideState } from "./glide";
import { agentPortraitUrl, gunPictureUrl, mapImageUrl, mapImagesEnabled } from "./mapImages";
import { agentDisplayName, getAgentByName, getMapByName } from "./catalog";
import { useFaceCard } from "./faceCard";
import { emptyFrame, indexRound } from "./frame";
import type { PlayerMotion, RoundFrame, Timeline } from "./frame";
import { RUN_SPEED, TRAIL_SECONDS, TRAIL_SPOTS } from "./movement";
import type { Movement } from "./movement";
import { healthNotRecorded, playerName, weaponName } from "./playerDisplay";
import { MAP_SIZE, mapProjection } from "./projection";
import type { MapProjection } from "./projection";
import { SpikeIcon, SpikeGlyph } from "./SpikeIcon";
import { mapThemeStyle, useMapPicture } from "./mapTheme";
import { useMapImage } from "./useMapImage";
import { useBoardZoom } from "./useBoardZoom";
import { BoardScaleContext, inSight, useBoardScale } from "./zoom";
import "./map.css";

type Player = NonNullable<Timeline["players"]>[number];

// The area names are 15 map units tall and the players' names 19, as on the prototype's board. A smaller board keeps
// a name and an area name 11 pixels on screen. A site is named by its letter, 15 pixels.
const LABEL_SIZE = 15;
const NAME_SIZE = 19;
const TEXT_MIN_PIXELS = 11;
const LABEL_MIN_PIXELS = 11;
const SITE_LETTER_SCALE = 15 / 11;
// The ring round a face, as a share of the face: in the team's colour, drawn full for the player's health.
const RING_SHARE = .09;
// Smooth: a travel cone is this faint at a run, and fainter as the player slows, so it fades in and out.
const CONE_OPACITY = .26;
const CONE_FULL_SPEED = RUN_SPEED / 2;
// Smooth: the arrow on a face shows from this share of a run, so a player standing or barely moving gets none, and it
// fades in and out with the speed as the cone does.
const ARROW_SPEED = RUN_SPEED / 10;
const ARROW_FULL_SPEED = RUN_SPEED / 4;
// Routes: the ring around a player grows for this many seconds without a new recorded place, by one icon size.
const RING_SECONDS = 8;
const TRAIL_OPACITY = .55;
// Recorded spots: a trail place whose age is not recorded is drawn steady at this share of its opacity, never fading.
const UNTIMED_FADE = .5;

function present(notes: ReactNode[]): ReactNode[] {
  return notes.filter((note) => note !== false && note !== undefined && note !== null && note !== "");
}

const movementNotices: Record<Movement, string> = {
  smooth: "Movement estimated between recorded spots",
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
/** Where the map shows a player's icon now: on their place, or on the way to it while it slides there. */
export type PlayerIcon = { player: Player; x: number; y: number };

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
  /** Given, the key, the explanations and the spike's state go into this list instead of the line above the map, which
   *  keeps only what is missing. The live replay puts them in the Appearance menu's Map key (no element while it is
   *  closed), so the map gets the room. */
  keySlot?: MapKeySlot;
  /** With a `keySlot`, the caller's own entries in its key, before the map's own. */
  keyEntries?: readonly MapKeyEntry[];
  /** What else the caller could not draw for want of a position, listed with the players who have none. */
  missing?: string[];
  /** What each player is doing at the moment shown, by player ID, as the caller's data says (e.g. an ability just
   *  used). Their card and their face's label say it. */
  doing?: ReadonlyMap<string, readonly PlayerDoing[]>;
} & (
  | { timeline: Timeline; at: string; frame?: never; hasSamples?: never }
  | { frame: RoundFrame; hasSamples: boolean; timeline?: never; at?: never }
);

/** Something a player is doing at the moment shown, in a few words, with a small picture of it. */
export interface PlayerDoing {
  key: string;
  text: string;
  icon?: ReactNode;
}

/** Where a map's key goes when it is not above the map: a list element, or null while it is not on screen. */
export interface MapKeySlot {
  element: HTMLElement | null;
}

/** A box on the board, in the board's units (0 to MAP_SIZE across). */
export interface BoardBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The way a moving player goes, in board radians, and how strongly the arrow on their face shows it. */
type Facing = { angle: number; opacity: number };

/** How much of a living player's ring is drawn: their health out of 100, or null when it was not recorded. */
function healthShare(player: Player) {
  return player.alive === true && typeof player.health === "number" ? Math.max(0, Math.min(1, player.health / 100)) : null;
}

/** A living player's health in words, or that it was not recorded. */
function healthText(player: Player) {
  if (player.alive !== true) return null;
  return typeof player.health === "number" ? `${player.health} HP` : healthNotRecorded;
}

/**
 * What the map says of a player, in their card and their face's label: what they hold, their health and what they are
 * doing, only as recorded. A weapon or health that was not recorded is said to be missing. A dead player holds nothing.
 */
function playerFacts(player: Player, carrier: boolean, doing: readonly PlayerDoing[] = []): PlayerDoing[] {
  const gun = player.weapon ? gunPictureUrl(player.weapon) : undefined;
  const health = healthText(player);
  return [
    player.alive !== false && { key: "weapon", text: weaponName(player.weapon),
      icon: gun && <img className="map-card-gun" src={gun} alt="" draggable={false} /> },
    health && { key: "health", text: health },
    player.alive === false && { key: "dead", text: "Dead" },
    player.alive === null && { key: "alive", text: "Alive or dead unknown" },
    carrier && { key: "spike", text: "Carrying the spike", icon: <SpikeIcon /> },
    ...doing,
  ].filter((fact): fact is PlayerDoing => Boolean(fact));
}

function Portrait({ player, coach, carrier, doing, uncertain, x, y, size, facing, broken, onError, onHover, onFocus,
  awaitedRef, top = false }: {
  player: Player; coach: boolean; carrier: boolean; doing?: readonly PlayerDoing[]; uncertain: boolean; x: number;
  y: number; size: number;
  facing: Facing | null; broken: boolean; onError: (url: string) => void;
  onHover: (id: string | null) => void; onFocus: (id: string | null) => void;
  /** The player whose face went while it had the focus. It takes the focus back when it is drawn again. */
  awaitedRef: RefObject<string | null>;
  /** A copy drawn over every other face, for the player hovered or focused: seen, but not a second control. */
  top?: boolean;
}) {
  const agent = agentDisplayName(player.agent);
  const url = agentPortraitUrl(player.agent);
  const label = [playerName(player.name), agent || "Unknown agent", ...playerFacts(player, carrier, doing)
    .map(fact => fact.text)].join(", ");
  const radius = size / 2;
  const ring = size * RING_SHARE;
  const around = 2 * Math.PI * (radius - ring / 2);
  const health = healthShare(player);
  const team = coach ? "coach" : "opponent";
  // The face is drawn at its own size, then scaled as a whole for the zoom, with what is inside it.
  const scale = useBoardScale();
  const { mark } = scale;
  // A face that goes while it has the focus, as while the next round loads, never says it lost it: its card closes with
  // it. The keyboard's place comes back with the same player's face, unless the focus went elsewhere meanwhile.
  const button = useRef<HTMLButtonElement>(null);
  const focused = useRef(false);
  const faceGone = useEffectEvent(() => {
    if (!focused.current) return;
    onFocus(null);
    awaitedRef.current = player.player_id;
  });
  const faceBack = useEffectEvent(() => {
    if (top || awaitedRef.current !== player.player_id) return;
    awaitedRef.current = null;
    if (document.activeElement === document.body) button.current?.focus({ preventScroll: true });
  });
  useEffect(() => {
    const face = button.current;
    faceBack();
    return () => { if (!face?.isConnected) faceGone(); };
  }, []);
  return (
    <g transform={`translate(${x} ${y})${mark === 1 ? "" : ` scale(${mark})`}`} className={top ? "map-player-top" : undefined} aria-hidden={top || undefined}>
      <foreignObject x={-size / 2} y={-size / 2} width={size} height={size} overflow="visible">
        <button ref={button} type="button" className="map-player" aria-label={label} inert={top}
          tabIndex={inSight(scale, { x, y }) ? undefined : -1}
          style={{ padding: player.alive === false ? 0 : ring, fontSize: size / 2 } as CSSProperties}
          data-team={team} data-dead={player.alive === false}
          onPointerEnter={() => onHover(player.player_id)} onPointerLeave={() => onHover(null)}
          onPointerMove={() => onHover(player.player_id)}
          onFocus={() => { focused.current = true; onFocus(player.player_id); }}
          onBlur={() => { focused.current = false; onFocus(null); }}>
          {player.alive === false
            ? <svg className="map-death" viewBox="0 0 24 24" aria-hidden="true" strokeLinecap="round">
                <path d="M6 6L18 18M18 6L6 18" stroke="var(--map-floor)" strokeWidth="5" />
                <path d="M6 6L18 18M18 6L6 18" stroke="currentColor" strokeWidth="3" />
              </svg>
            : url && !broken
            ? <img src={url} alt="" draggable={false} referrerPolicy="no-referrer" onError={() => onError(url)} />
            : <span aria-hidden="true">{(agent || "?").slice(0, 2)}</span>}
        </button>
      </foreignObject>
      {/* The spike on its carrier's face, about half the face and over its lower right edge, whatever the face's size. */}
      {carrier && <g className="map-carrier" aria-hidden="true">
        <svg x={size * .19} y={size * .17} width={size * .44} height={size * .44} viewBox="0 0 24 24"><SpikeGlyph /></svg>
      </g>}
      {/* The ring in the team's colour: faint all round, and bright for the player's health when it was recorded. A
          ring with gaps: the way to the next recorded place is unknown. */}
      {player.alive !== false && <g className="map-ring" data-team={team} data-uncertain={uncertain} aria-hidden="true"
        strokeWidth={ring}>
        <circle className="map-ring-track" r={radius - ring / 2} data-full={health === null || undefined} />
        {health !== null && health > 0 && <circle className="map-ring-health" r={radius - ring / 2}
          strokeDasharray={`${around * health} ${around}`} transform="rotate(-90)" />}
        {uncertain && <circle className="map-ring-gaps" r={radius - ring / 2} />}
      </g>}
      {/* A small wedge on the face's edge, pointing the way the player moves. */}
      {facing && <polygon className="map-facing" data-team={team} aria-hidden="true"
        points={`${radius + size * .24},0 ${radius - 1},${-size * .17} ${radius - 1},${size * .17}`}
        transform={`rotate(${facing.angle * 180 / Math.PI})`} opacity={facing.opacity} />}
    </g>
  );
}

/** Both the moving mark and the map key use the same visibility threshold. */
function coneOpacity(player: Player, motion: PlayerMotion | undefined) {
  if (!motion || motion.uncertain || motion.heading === null || player.alive !== true || !player.position) return 0;
  const opacity = CONE_OPACITY * Math.min(1, motion.speed / CONE_FULL_SPEED);
  return opacity > .005 ? opacity : 0;
}

/** Smooth: a travel cone while they move. Recorded spots: a fading trail of their last
 *  few places. Routes: their way this round, and a ring that grows while their last recorded place gets older. */
function PlayerMovement({ movement, motion, player, team, x, y, size, view, floor }: {
  movement: Movement; motion: PlayerMotion; player: Player; team: "coach" | "opponent";
  x: number; y: number; size: number; view: MapProjection; floor: Floor | null;
}) {
  const colour = `var(--color-team-${team})`;
  const { mark } = useBoardScale();
  if (movement === "smooth") {
    const cone = coneOpacity(player, motion);
    if (!floor || !cone || motion.heading === null || !player.position) return null;
    const angle = boardAngle(view.project, player.position, motion.heading);
    return <polygon className="map-motion" fill={colour} aria-hidden="true"
      points={travelCone({ x, y }, angle, floor, view.rotation)} opacity={cone} />;
  }
  const trail = motion.trail.map(spot => ({ ...view.project(spot.position), age: spot.age, time: spot.time }));
  const route = [...trail, { x, y }];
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
              <circle cx={spot.x} cy={spot.y} r={3.5 * mark} />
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

/** What the map knows of a living player's movement, for the tooltip. */
function MotionTip({ movement, player, motion }: { movement: Movement; player: Player; motion?: PlayerMotion }) {
  if (!motion || player.alive !== true) return null;
  if (movement !== "smooth") {
    if (motion.since === null) return <small>Last recorded spot: time not recorded</small>;
    const since = motion.since < 1 ? "less than 1 s" : `${Math.floor(motion.since)} s`;
    return <small>Last recorded spot: {since} ago</small>;
  }
  return motion.uncertain
    ? <small title="Too far for a run, or its time is not exact">Way to next spot unknown</small>
    : null;
}

export function MapView({ mapName, timeline, at, frame, hasSamples, coachTeamId, showPlayers = true,
  glide = false, underlay, belowPlayers, children, notices, explanations: drawn = [], region, keySlot,
  keyEntries = [], missing: notDrawn = [], doing }: MapViewProps) {
  const { icons, iconBackground, nameplates, callouts, viewFrom, travelCones, movement: chosen } =
    useContext(AppearanceContext);
  const map = getMapByName(mapName);
  const view = useMemo(() => map && mapProjection(map, viewFrom), [map, viewFrom]);
  const art = useMapImage(mapImageUrl(mapName));
  const picture = useMapPicture(art.image);
  // The frame says which movement style it was worked out for. A map given only the round works it out for the coach's.
  const movement = frame ? frame.movement ?? "smooth" : chosen;
  const floor = useMemo(() => showPlayers && travelCones && movement === "smooth" && art.image ? readFloor(art.image) : null,
    [showPlayers, travelCones, movement, art.image]);
  const board = useRef<SVGSVGElement>(null);
  const rotation = view?.rotation;
  // Zoomed in, faces grow gently on screen and text keeps its size, so players standing close open up (D-067).
  const { viewBox, zoomed, scale } = useBoardZoom(board, region, rotation);
  const faceSize = PORTRAIT_SIZE * iconScale[icons];
  const size = faceSize * scale.mark;
  const previousTurn = useRef({ mapName, rotation });
  useLayoutEffect(() => {
    const { mapName: fromMap, rotation: from } = previousTurn.current;
    previousTurn.current = { mapName, rotation };
    // Only a change of side on the same map turns the board; another map is simply drawn its own way.
    if (fromMap !== mapName || from === undefined || rotation === undefined || from === rotation || region
      || window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return;
    // The new projection has already turned all layers together. Animate from the old orientation.
    const turn = (rotation - from + 360) % 360;
    const animation = board.current?.animate?.([{ transform: `rotate(${-turn}deg)` }, { transform: "rotate(0)" }],
      { duration: 340, easing: "cubic-bezier(.2,.75,.25,1)" });
    return () => animation?.cancel();
  }, [mapName, rotation, region]);
  const { unit, zoom } = scale;
  const figure = useRef<HTMLElement>(null);
  const card = useRef<HTMLDivElement>(null);
  useFaceCard(card, figure, Boolean(map && view));
  const labelSize = Math.max(LABEL_SIZE / zoom, LABEL_MIN_PIXELS * unit);
  // A site is named by its letter alone, as on the board: "A", not "A Site".
  const labels = useMemo(() => {
    if (!map || !view) return null;
    const areas = namedAreas(map, callouts);
    const sites = new Set(areas.filter(area => area.name.endsWith(" Site")).map(area => area.name.slice(0, -5)));
    return <g className="map-areas" style={{ "--map-label-size": `${labelSize}px` } as CSSProperties}>
      {areaLabels(areas.map(area => ({ ...area, name: area.name.replace(/ Site$/, "") })), view.project, labelSize)
        .map(({ name, x, y }) => <text key={name} x={x} y={y} className={sites.has(name) ? "map-site-letter" : undefined}
          fontSize={sites.has(name) ? labelSize * SITE_LETTER_SCALE : undefined}>{name}</text>)}
    </g>;
  }, [map, view, labelSize, callouts]);
  const nameSize = Math.max(NAME_SIZE / zoom, TEXT_MIN_PIXELS * unit);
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
  const awaitedRef = useRef<string | null>(null);
  const selectedId = interaction[interaction.last] ?? interaction.hover ?? interaction.focus;
  const selected = players.find(player => player.player_id === selectedId && player.position);

  const markers = showPlayers && view ? playerMarkers(players, view.project) : [];
  const previousSlide = useRef<SlideState | null>(null);
  const ease = glide && !window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  // Smooth moves the players itself. The other styles slide each player to a newly recorded place, from real time and
  // the last committed frame.
  const smooth = movement === "smooth";
  // eslint-disable-next-line react-hooks/purity, react-hooks/refs
  const slid = smooth ? null : slideMarkers(markers, previousSlide.current, performance.now(), ease, size, view?.rotation);
  const shown: PlayerIcon[] = slid?.shown ?? markers;
  const previousNames = useRef(new Map<string, number>());
  const nameFaces = shown.map(({ player, x, y }) => ({
    id: player.player_id, x, y, name: player.alive === false ? undefined : playerName(player.name),
  }));
  // Use the last committed frame's choices, just as for the sliding portraits.
  // eslint-disable-next-line react-hooks/refs
  const names = nameplates ? placePlayerNames(nameFaces, size, nameSize, previousNames.current, region) : [];
  useLayoutEffect(() => {
    previousSlide.current = slid && slid.state;
    previousNames.current = new Map(names.map(({ id, slot }) => [id, slot]));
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
  if (!map || !view) return <p className="map-missing">{mapName ? `No map of ${mapName}` : "Map not recorded"}</p>;

  const missing = players.filter(player => !player.position).map(player => playerName(player.name));
  // The feed records no facing, so the arrow shows the way the player moves, which Smooth estimates between recorded
  // places, the way the cones point. Standing, slowing to a stop or on a way that is unknown, there is no arrow.
  const facingOf = (player: Player): Facing | null => {
    const look = motion?.get(player.player_id);
    if (movement !== "smooth" || !look || look.uncertain || look.heading === null || player.alive !== true
      || !player.position || look.speed < ARROW_SPEED) return null;
    return { angle: boardAngle(view.project, player.position, look.heading),
      opacity: Math.min(1, look.speed / ARROW_FULL_SPEED) };
  };
  const carrier = spike.kind === "carried"
    ? players.find(player => player.player_id === spike.playerId && player.alive !== false)
    : undefined;
  const selectedFacts = selected
    ? playerFacts(selected, carrier?.player_id === selected.player_id, doing?.get(selected.player_id)) : [];
  const spikePoint = (spike.kind === "planted" || spike.kind === "dropped") && spike.actorPosition
    ? view.project(spike.actorPosition) : null;
  let spikeLabel: string | undefined;
  switch (spike.kind) {
    case "planted": spikeLabel = spikePoint ? "Spike planted where the planter stood" : "Spike planted - spot unknown"; break;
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
  // A picture of a box explains how players are drawn only when one is in it.
  const drawnHere = region ? shown.some(({ x, y }) => x >= region.x && x <= region.x + region.width
    && y >= region.y && y <= region.y + region.height) : players.length > 0;
  const howDrawn = present([
    showPlayers && drawnHere && movement !== "smooth" && movementNotices[movement],
    showPlayers && drawnHere && movement === "smooth"
      && "Arrow on a face: the way the player is moving, not where they look",
    showPlayers && floor && "Cones show the way of travel, not aim",
  ]);
  const explanations = [...howDrawn, ...drawn];
  const estimated = showPlayers && drawnHere && movement === "smooth" && movementNotices.smooth;
  const spikeNote = showPlayers && spikeLabel && <span className={spike.kind === "planted" ? "map-planted" : undefined}>
    {spike.kind === "planted" && <SpikeIcon planted />}{spikeLabel}
  </span>;
  const missingNotes = present([
    mapMissing && "Map picture missing",
    portraitMissing && "Agent pictures missing",
    showPlayers && players.length === 0 && ((hasSamples ?? Boolean(timeline?.players?.length))
      ? "No positions yet" : "No positions recorded"),
    showPlayers && missing.length > 0 && `No position for ${missing.join(", ")}`,
    ...notDrawn,
  ]);
  const ownNotes = present([estimated, ...missingNotes, spikeNote]);
  // With a slot for the key, the line above the map keeps only what is missing, so a player who is not drawn is still
  // explained there. The key is a short list of drawn marks, with the way the map moves its players and the spike's
  // state; each says in a few words what a mark means, and its hover title says the rest.
  const playersShown = showPlayers && players.length > 0;
  const spikeKey = carrier?.position ? `${playerName(carrier.name)} has the spike` : spikeLabel;
  const livingShown = showPlayers && shown.some(({ player }) => player.alive === true);
  const ownKey = !keySlot ? [] : keyList([
    livingShown && { id: "health", sample: keySamples.health, label: "Health left",
      title: "The bright part of the ring is the health left, out of 100. A whole, dimmer ring: health not recorded." },
    playersShown && movement === "smooth" && { id: "estimated", sample: keySamples.estimated, label: "Estimated movement",
      title: movementNotices.smooth },
    playersShown && movement === "recorded" && { id: "recorded", sample: keySamples.lastSpot, label: "Last recorded spot",
      title: movementNotices.recorded },
    playersShown && movement === "routes" && { id: "routes", sample: keySamples.ring, label: "Older spot, bigger ring",
      title: movementNotices.routes },
    shown.some(({ player }) => facingOf(player)) && { id: "facing", sample: keySamples.movingThisWay, label: "Moving this way",
      title: "The way the player is moving, not where they look" },
    Boolean(floor) && shown.some(({ player }) => coneOpacity(player, motion?.get(player.player_id)))
      && { id: "travel", sample: keySamples.travel, label: "Way of travel",
      title: "Cones show the way of travel, not aim" },
    showPlayers && spikeKey !== undefined && { id: "spike", label: spikeKey,
      sample: <g color="var(--color-ink)">
        <SpikeGlyph planted={spike.kind === "planted"} />
      </g> },
  ]);

  return (
    <figure ref={figure} className="map-view" style={{ ...mapThemeStyle, "--map-zoom": zoom, "--map-mark": scale.mark } as CSSProperties}
      aria-label={`${map.name} round map`} data-icon-background={iconBackground}
      data-movement={movement} data-glide={ease} data-key={keySlot ? "elsewhere" : undefined}>
      <BoardScaleContext value={scale}>
      <svg ref={board} className="map-board" data-zoomed={zoomed || undefined}
        viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`}
        style={region ? { aspectRatio: `${region.width} / ${region.height}` } : undefined}
        preserveAspectRatio="xMidYMid meet" role="group" aria-label={`${map.name} map`}
        overflow={region ? undefined : "visible"}>
        {picture && <image href={picture.href} width={MAP_SIZE} height={MAP_SIZE} className="map-art"
          data-painted={picture.painted}
          transform={`rotate(${view.rotation} ${MAP_SIZE / 2} ${MAP_SIZE / 2})`} />}
        {underlay?.(view)}
        {shown.map(({ player, x, y }) => {
          const look = motion?.get(player.player_id);
          if (!look) return null;
          const team = player.team_id === coachTeamId ? "coach" : "opponent";
          return <PlayerMovement key={player.player_id} movement={movement} motion={look} player={player} team={team}
            x={x} y={y} size={size} view={view} floor={floor} />;
        })}
        {labels}
        {belowPlayers?.(view, shown)}
        {[...shown, ...shown.filter(({ player }) => player.player_id === selected?.player_id)].map(({ player, x, y }, index) =>
          <Portrait key={index < shown.length ? player.player_id : "top"} top={index >= shown.length}
            player={player} x={x} y={y} size={faceSize}
            coach={player.team_id === coachTeamId} carrier={carrier?.player_id === player.player_id}
            doing={doing?.get(player.player_id)}
            uncertain={player.alive === true && Boolean(motion?.get(player.player_id)?.uncertain)}
            facing={facingOf(player)}
            broken={failedPortraits.has(agentPortraitUrl(player.agent) ?? "")}
            onError={url => setFailedPortraits(previous => new Set([...previous, url]))}
            onHover={id => interact("hover", id)} onFocus={id => interact("focus", id)} awaitedRef={awaitedRef} />)}
        {/* Each portrait's button already says the name. */}
        {nameplates && <g className="map-names" aria-hidden="true" fontSize={nameSize}>
          {names.map(({ id, name, x, y }) => <text key={id} x={x} y={y}>{name}</text>)}
        </g>}
        {children?.(view)}
        {showPlayers && spikePoint && <g className="map-spike" data-state={spike.kind}
          transform={`translate(${spikePoint.x} ${spikePoint.y})`} role="img"
          aria-label={spike.kind === "planted" ? "Planter position at plant" : "Player position at drop"}>
          {spike.kind === "planted" && <circle className="map-plant-wave" r={23 * scale.mark} />}
          <g transform={`scale(${1.6 * scale.mark}) translate(-12 -12)`}>
            <SpikeGlyph planted={spike.kind === "planted"} />
          </g>
        </g>}
      </svg>
      </BoardScaleContext>
      {/* The hovered or focused player's card, beside their face (useFaceCard). */}
      {showPlayers && selected && <div ref={card} className="map-card" role="tooltip">
        {/* Health sits on the name's line, as in the side panel. */}
        <p className="map-card-name">
          <strong>{playerName(selected.name)}</strong><span>{agentDisplayName(selected.agent) ?? "Unknown agent"}</span>
          {selectedFacts.filter(fact => fact.key === "health").map(fact => <b key={fact.key}>{fact.text}</b>)}
        </p>
        {selectedFacts.filter(fact => fact.key !== "health").map(fact =>
          <p key={fact.key} className="map-card-fact" data-icon={Boolean(fact.icon)}>
            {fact.icon && <span className="map-card-icon" aria-hidden="true">{fact.icon}</span>}<span>{fact.text}</span>
          </p>)}
        <MotionTip movement={movement} player={selected} motion={motion?.get(selected.player_id)} />
      </div>}
      <figcaption className="map-notices">
        {keySlot ? missingNotes.map((note, index) => <span key={index}>{note}</span>)
          : notices ? <>
            {notices}
            {/* With a key, the notes follow it in smaller type and wrap to a second line when they don't fit; the
                static explanations sit behind an info marker. */}
            {ownNotes.map((note, index) => <span key={index} className="map-note-inline">{note}</span>)}
            {explanations.length > 0 && <MapNotes>{explanations}</MapNotes>}
          </> : [...ownNotes, ...explanations].map((note, index) => <span key={index}>{note}</span>)}
      </figcaption>
      {keySlot?.element && createPortal(<MapKeyItems entries={[...keyEntries, ...ownKey]} />, keySlot.element)}
    </figure>
  );
}
