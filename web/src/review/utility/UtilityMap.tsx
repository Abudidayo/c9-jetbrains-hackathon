import { isPlacedFromAfar, isToxicScreen } from "../../map/abilities";
import { useContext, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { createPortal, flushSync } from "react-dom";
import type { components } from "../../api/schema";
import { getMapByName, MapView, type BoardBox, type MapLayer } from "../../map";
import { AppearanceContext, iconScale } from "../../map/appearance";
import { abilityStyle } from "../../map/mapTheme";
import { MAP_SIZE, type MapProjection } from "../../map/projection";
import { useScreenUnit } from "../../map/useScreenUnit";
import { AtScale } from "../../map/AtScale";
import { inSight, useBoardScale, type BoardScale } from "../../map/zoom";
import { watchLeadSeconds } from "../stats/duelsGrid";
import { CastDirection } from "./CastDirection";
import { AbilityIcon } from "./AbilityIcon";
import { placeOfUse, type AbilityUse, type UtilityAbility, type UtilityState } from "./useUtilityState";
import { clock, filtersText, placeLabel } from "./utilityText";
import { utilityView, type AbilityChoice } from "./utilityView";
import "./utility.css";

type Team = components["schemas"]["Team"];

// The prototype's 27px mark on a map about 700px tall, in the map's 1024 units. It is the medium icon size.
export const MARK_SIZE = 40;
// The list of a stack's uses, in screen pixels. Longer than its most rows, it scrolls inside its box. Wide enough for
// "Round 22, 1:48 after the barriers dropped" beside a scrollbar that takes room, as on Windows.
const LIST_WIDTH = 280;
const LIST_ROW = 30;
const LIST_GAP = 6;
const LIST_MOST_ROWS = 6;
const LIST_PADDING = 6;

const emptyTimeline: components["schemas"]["Timeline"] = {
  game_id: "", round_number: 0, players: [], events: [], missing: {}, alive: [], star_uses: [],
};
const emptyTime = "1970-01-01T00:00:00Z";

function whenText(use: AbilityUse) {
  const after = use.seconds_after_buy_phase;
  if (after === null) return "time after the barriers dropped not recorded";
  return after < 0 ? "before the barriers dropped" : `${clock(after)} after the barriers dropped`;
}

function markLabel(ability: AbilityChoice, use: AbilityUse) {
  const place = placeLabel({ place: use.place, status: use.place_status });
  return `${ability.info.name}, round ${use.round_number}, ${whenText(use)}, ${place}. Watch in the Replay`;
}

type Watch = (roundNumber: number, seconds: number) => void;
const watchUse = (watch: Watch, use: AbilityUse) => watch(use.round_number, Math.max(0, use.seconds - watchLeadSeconds));

/** Uses drawn as one mark: one use, or uses so close that their marks would cover one another. */
interface Stack {
  /** The answer's index of its first use, so the key stays while the uses around it change. */
  key: number;
  x: number;
  y: number;
  uses: { use: AbilityUse; index: number }[];
}

function stacksOf(placed: { use: AbilityUse; index: number }[], projection: MapProjection, size: number) {
  // The button and its count badge must have separate hit areas. Keep each stack at its first cast's
  // recorded point, and keep all of the original places in the list.
  const hitSize = size + 6;
  const stacks: Stack[] = [];
  for (const item of placed) {
    const { x, y } = projection.project(item.use.cast_position!);
    const near = stacks.find((stack) => Math.abs(stack.x - x) < hitSize && Math.abs(stack.y - y) < hitSize);
    if (near) near.uses.push(item);
    else stacks.push({ key: item.index, x, y, uses: [item] });
  }
  return stacks;
}

const wholeMap: BoardBox = { x: 0, y: 0, width: MAP_SIZE, height: MAP_SIZE };

/**
 * Where a stack's list sits, in screen pixels from the stack's centre, so that all of it is on the map, or on the part
 * of it in sight when zoomed in (`bounds`, in board units), and the mark that closes it stays in sight: beside the
 * mark, towards the middle, else on the other side, else above or below it, wherever there is more room. A list taller
 * than its most rows or than the room it has scrolls inside its box, so every use stays reachable.
 */
function stackListBox(stack: { x: number; y: number }, markSize: number, count: number, unit: number,
  bounds: BoardBox = wholeMap) {
  const edge = {
    left: bounds.x / unit, top: bounds.y / unit,
    right: (bounds.x + bounds.width) / unit, bottom: (bounds.y + bounds.height) / unit,
  };
  const centre = { x: stack.x / unit, y: stack.y / unit };
  const radius = markSize / 2 / unit;
  const width = Math.min(LIST_WIDTH, edge.right - edge.left - 2 * LIST_GAP);
  const rows = Math.min(count * LIST_ROW, LIST_MOST_ROWS * LIST_ROW) + LIST_PADDING;
  const withinX = (start: number, size: number) => Math.max(edge.left + LIST_GAP, Math.min(start, edge.right - LIST_GAP - size));
  const withinY = (start: number, size: number) => Math.max(edge.top + LIST_GAP, Math.min(start, edge.bottom - LIST_GAP - size));
  // The room between the mark and each edge, less a gap at each end.
  const room = {
    left: centre.x - edge.left - radius - 2 * LIST_GAP,
    right: edge.right - centre.x - radius - 2 * LIST_GAP,
    above: centre.y - edge.top - radius - 2 * LIST_GAP,
    below: edge.bottom - centre.y - radius - 2 * LIST_GAP,
  };
  const ways = stack.x > bounds.x + bounds.width / 2 ? (["left", "right"] as const) : (["right", "left"] as const);
  const beside = ways.find((way) => room[way] >= width);
  if (beside) {
    const height = Math.min(rows, edge.bottom - edge.top - 2 * LIST_GAP);
    const x = beside === "left" ? centre.x - radius - LIST_GAP - width : centre.x + radius + LIST_GAP;
    return { x: x - centre.x, y: withinY(centre.y - radius, height) - centre.y, width, height };
  }
  const below = room.below >= room.above;
  const height = Math.min(rows, Math.max(below ? room.below : room.above, LIST_ROW + LIST_PADDING));
  const y = below ? centre.y + radius + LIST_GAP : centre.y - radius - LIST_GAP - height;
  return { x: withinX(centre.x - width / 2, width) - centre.x, y: withinY(y, height) - centre.y, width, height };
}

const stackId = (key: number) => `utility-stack-${key}`;
function stackLabel(ability: AbilityChoice, stack: Stack) {
  const place = placeOfUse(stack.uses[0].use);
  const samePlace = stack.uses.every(({ use }) => placeOfUse(use) === place);
  return `${ability.info.name}, ${stack.uses.length} ${samePlace ? "uses here" : "nearby uses"}`;
}

/** Where `place`, a box drawn on the board, is on screen, from the top left of the map's frame that holds the board. */
function useFramePlace(place: RefObject<SVGElement | null>) {
  const [at, setAt] = useState<{ frame: HTMLElement; left: number; top: number }>();
  useLayoutEffect(() => {
    const measure = () => {
      const frame = place.current?.closest<HTMLElement>(".map-view");
      const box = place.current?.getBoundingClientRect();
      if (!frame || !box) return;
      const edge = frame.getBoundingClientRect();
      const [left, top] = [box.left - edge.left, box.top - edge.top];
      setAt((now) => now?.frame === frame && now.left === left && now.top === top ? now : { frame, left, top });
    };
    measure();
    const board = place.current?.ownerSVGElement;
    if (!board || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(board);
    return () => observer.disconnect();
  });
  return at;
}

/** The uses of one stack, each a way into the Replay, beside the mark at the size it has on screen. The list scrolls, so
 *  it lies over the board, in the map's frame: inside the board Safari would misplace it (map.css). */
function StackList({ stack, size, ability, watch, close }: {
  stack: Stack; size: number; ability: AbilityChoice; watch: Watch; close: () => void;
}) {
  const place = useRef<SVGRectElement>(null);
  const unit = useScreenUnit(place);
  const scale = useBoardScale();
  const box = stackListBox(stack, size, stack.uses.length, unit, scale.visible);
  // As the marks: zoomed out of sight, the uses are not in the Tab order.
  const tabIndex = inSight(scale, stack) ? undefined : -1;
  // The zoom draws the list again at every step, so it stays beside its mark.
  const at = useFramePlace(place);
  return (
    <g transform={`translate(${stack.x} ${stack.y}) scale(${unit})`}>
      <rect ref={place} className="utility-uses-place" x={box.x} y={box.y} width={box.width} height={box.height} fill="none" />
      {at && createPortal(
        <div id={`${stackId(stack.key)}-list`} className="utility-uses" role="group" aria-label={stackLabel(ability, stack)}
          style={{ left: at.left, top: at.top, width: box.width, maxHeight: `${box.height}px` }}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            close();
          }}>
          {stack.uses.map(({ use, index }) => (
            <button key={index} type="button" tabIndex={tabIndex} aria-label={markLabel(ability, use)}
              title={markLabel(ability, use)} onClick={() => watchUse(watch, use)}>
              Round {use.round_number}, {whenText(use)}
            </button>
          ))}
        </div>, at.frame)}
    </g>
  );
}

interface UtilityMapProps {
  game: components["schemas"]["Game"];
  coachTeam: Team | undefined;
  opponentTeam: Team | undefined;
  state: UtilityMapState;
  watch: Watch;
  /** The coach's drawings, above the marks. */
  children?: MapLayer;
  /** Only this part of the map (a snapshot of a box on it). */
  region?: BoardBox;
  /** A picture that is only looked at (a snapshot): its marks are not ways into the Replay. */
  still?: boolean;
}

/** What the map needs of the Utility tab: the choices and the answer shown. */
export type UtilityMapState = Pick<UtilityState,
  "teamId" | "player" | "abilityId" | "keptPlace" | "pointedPlace" | "shown" | "stale">;

/** Each use of the chosen ability, drawn where the player stood when they used it. */
export function UtilityMap({ game, coachTeam, opponentTeam, state, watch, children, region, still }: UtilityMapProps) {
  const size = MARK_SIZE * iconScale[useContext(AppearanceContext).icons];
  const stats = state.shown;
  const view = stats ? utilityView(stats, state, opponentTeam?.id ?? coachTeam?.id) : undefined;
  const ability = view?.ability;
  const active = view?.activePlace;
  // Utility placed from afar never acted where the player stood, so its marks say so, dashed, as in the Replay.
  const afar = ability ? isPlacedFromAfar(ability.row.ability_id) : false;
  // The stack whose list is open, for the ability it was opened on.
  const [open, setOpen] = useState<{ row: UtilityAbility; key: number }>();
  // Other marks close it for good, so it doesn't open by itself when the coach comes back to these.
  if (open && open.row !== ability?.row) setOpen(undefined);
  // Each use keeps its place in the answer as its key: two uses can share a round and a moment. Only the uses with a
  // position are drawn, and while a place is pointed at or kept, only that place's uses.
  const placed = (ability?.row.uses ?? []).map((use, index) => ({ use, index }))
    .filter(({ use }) => use.cast_position && (!active || placeOfUse(use) === active));
  const deployments = placed.filter(({ use }) => use.screen_deploy && use.cast_direction);
  const playerName = view?.player?.name?.trim() || "The player";

  // Opening a list moves the focus into it. A list can also go and come back by itself, when the icon size or the place
  // pointed at changes and changes back. Then the focus stays where the coach is.
  function openList(row: UtilityAbility, key: number) {
    flushSync(() => setOpen({ row, key }));
    document.getElementById(`${stackId(key)}-list`)?.querySelector("button")?.focus();
  }

  function closeList(key: number) {
    setOpen(undefined);
    document.getElementById(stackId(key))?.focus();
  }

  function marks(projection: MapProjection, scale: BoardScale) {
    if (!ability) return null;
    // Zoomed in, a mark grows gently on screen, so uses close together come apart (D-067).
    const { mark } = scale;
    const stacks = stacksOf(placed, projection, size * mark);
    const opened = open && stacks.find((stack) => stack.key === open.key && stack.uses.length > 1);
    return (
      <g className="utility-marks" data-stale={state.stale || undefined} data-afar={afar || undefined}
        style={abilityStyle(ability.info.slot)}>
        {deployments.map(({ use, index }) => <CastDirection key={index} cast={use} view={projection} />)}
        {stacks.map((stack) => {
          const [{ use }] = stack.uses;
          const many = stack.uses.length > 1;
          const expanded = stack === opened;
          const tabIndex = inSight(scale, stack) ? undefined : -1;
          return (
            <foreignObject key={stack.key} x={stack.x / mark - size / 2} y={stack.y / mark - size / 2}
              width={size} height={size} overflow="visible" transform={mark === 1 ? undefined : `scale(${mark})`}>
              {many ? (
                <button id={stackId(stack.key)} type="button" className="utility-mark" tabIndex={tabIndex}
                  aria-label={`${stackLabel(ability, stack)}. Show them`} title={`${stackLabel(ability, stack)}. Show them`}
                  aria-expanded={expanded} aria-controls={expanded ? `${stackId(stack.key)}-list` : undefined}
                  onClick={() => expanded ? setOpen(undefined) : openList(ability.row, stack.key)}
                  onKeyDown={(event: KeyboardEvent) => {
                    if (!expanded || event.key !== "Escape") return;
                    event.preventDefault();
                    closeList(stack.key);
                  }}>
                  <AbilityIcon info={ability.info} letters />
                  <span className="utility-mark-count">{stack.uses.length}</span>
                </button>
              ) : (
                <button type="button" className="utility-mark" tabIndex={tabIndex}
                  aria-label={markLabel(ability, use)} title={markLabel(ability, use)} onClick={() => watchUse(watch, use)}>
                  <AbilityIcon info={ability.info} letters />
                </button>
              )}
            </foreignObject>
          );
        })}
        {opened && <StackList stack={opened} size={size * mark} ability={ability} watch={watch} close={() => closeList(opened.key)} />}
      </g>
    );
  }

  // The key explains the marks, so it shows only when there are marks to explain. It sits in the map's notices row, in
  // a few words: the marks are where the player stood, never where the ability landed. The rest is on hover.
  const toxic = ability && isToxicScreen(ability.row.ability_id);
  const short = afar ? `Where ${playerName} stood. Where it acted is unknown` : `Where ${playerName} stood, not where it landed`;
  const long = [
    afar ? `Each mark is where ${playerName} stood when using ${ability?.info.name}. It is placed from afar, so where it acted is not in the data.`
      : `Each mark is where ${playerName} stood when using ${ability?.info.name}, not where it landed.`,
    stats && !still && `Marks for ${filtersText(stats.filters.side, stats.filters.part)}.`,
    toxic && (deployments.length
      ? "Green arrows show possible reach at deployment (up to 60 m), cut off at the map edge. The screen may be shorter and where the wall ended is not in the data."
      : "No deployment with recorded aim here."),
    !still && "Click one to watch it.",
  ].filter(Boolean).join(" ");
  const key = ability && placed.length
    ? <span className="utility-key" title={long}>
      <span aria-hidden="true">{short}{toxic && deployments.length ? ". Arrows: longest possible reach" : ""}</span>
      <span className="sr-only">{long}</span>
    </span>
    // With no marks the key's line is kept empty, so the map doesn't move as marks load or another ability is picked.
    : still ? undefined : <span className="utility-key" aria-hidden="true">&nbsp;</span>;
  return (
    <div className="review-map-content">
      {getMapByName(game.map)
        ? (
          <MapView mapName={game.map} timeline={emptyTimeline} at={emptyTime} coachTeamId="" showPlayers={false}
            region={region} notices={key}>
            {(projection) => <><AtScale>{scale => marks(projection, scale)}</AtScale>{children?.(projection)}</>}
          </MapView>
        )
        : <div className="review-map-notices"><p>{game.map ? `No map of ${game.map}` : "Map not recorded"}</p></div>}
    </div>
  );
}
