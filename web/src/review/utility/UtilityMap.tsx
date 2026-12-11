import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { components } from "../../api/schema";
import { getMapByName, MapView, type MapLayer } from "../../map";
import { MAP_SIZE, type MapProjection } from "../../map/projection";
import { useScreenUnit } from "../../map/useScreenUnit";
import { watchLeadSeconds } from "../stats/duelsGrid";
import { AbilityIcon } from "./AbilityIcon";
import { placeOfUse, type AbilityUse, type UtilityAbility, type UtilityState } from "./useUtilityState";
import { clock, placeLabel } from "./utilityText";
import { utilityView, type AbilityChoice } from "./utilityView";
import "./utility.css";

type Team = components["schemas"]["Team"];

// The prototype's 30px mark on a map about 700px tall, in the map's 1024 units.
export const MARK_SIZE = 44;
// Marks closer than this cover most of one another, so they are drawn as one mark that lists its uses.
const STACK_DISTANCE = MARK_SIZE / 3;
// The list of a stack's uses, in screen pixels.
const LIST_WIDTH = 250;
const LIST_ROW = 30;
const LIST_GAP = 6;

const emptyTimeline: components["schemas"]["Timeline"] = {
  game_id: "", round_number: 0, players: [], events: [], missing: {},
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

function stacksOf(placed: { use: AbilityUse; index: number }[], projection: MapProjection) {
  const stacks: Stack[] = [];
  for (const item of placed) {
    const { x, y } = projection.project(item.use.cast_position!);
    const near = stacks.find((stack) => Math.hypot(stack.x - x, stack.y - y) < STACK_DISTANCE);
    if (near) near.uses.push(item);
    else stacks.push({ key: item.index, x, y, uses: [item] });
  }
  return stacks;
}

const stackId = (key: number) => `utility-stack-${key}`;
const stackLabel = (ability: AbilityChoice, stack: Stack) => `${ability.info.name}, ${stack.uses.length} uses here`;

/** The uses of one stack, each a way into the Replay, beside the mark at the size it has on screen. */
function StackList({ stack, ability, watch, close }: {
  stack: Stack; ability: AbilityChoice; watch: Watch; close: () => void;
}) {
  const anchor = useRef<SVGGElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const unit = useScreenUnit(anchor);
  useEffect(() => {
    first.current?.focus();
  }, []);
  const radius = MARK_SIZE / 2 / unit;
  // On the right half of the map the list opens to the left, so it stays on the map.
  const x = stack.x > MAP_SIZE / 2 ? -(radius + LIST_GAP + LIST_WIDTH) : radius + LIST_GAP;
  return (
    <g ref={anchor} transform={`translate(${stack.x} ${stack.y}) scale(${unit})`}>
      <foreignObject x={x} y={-radius} width={LIST_WIDTH} height={stack.uses.length * LIST_ROW + 2} overflow="visible">
        <div id={`${stackId(stack.key)}-list`} className="utility-uses" role="group" aria-label={stackLabel(ability, stack)}
          onKeyDown={(event) => event.key === "Escape" && close()}>
          {stack.uses.map(({ use, index }, order) => (
            <button key={index} ref={order === 0 ? first : undefined} type="button" aria-label={markLabel(ability, use)}
              title={markLabel(ability, use)} onClick={() => watchUse(watch, use)}>
              Round {use.round_number}, {whenText(use)}
            </button>
          ))}
        </div>
      </foreignObject>
    </g>
  );
}

interface UtilityMapProps {
  game: components["schemas"]["Game"];
  coachTeam: Team | undefined;
  opponentTeam: Team | undefined;
  state: UtilityState;
  watch: Watch;
  /** The coach's drawings, above the marks. */
  children?: MapLayer;
}

/** Each use of the chosen ability, drawn where the player stood when they used it. */
export function UtilityMap({ game, coachTeam, opponentTeam, state, watch, children }: UtilityMapProps) {
  const stats = state.shown;
  const view = stats ? utilityView(stats, state, opponentTeam?.id ?? coachTeam?.id) : undefined;
  const ability = view?.ability;
  const team = view?.teamId === coachTeam?.id ? "coach" : "opponent";
  const active = view?.activePlace;
  // The stack whose list is open, for the ability it was opened on.
  const [open, setOpen] = useState<{ row: UtilityAbility; key: number }>();
  // Each use keeps its place in the answer as its key: two uses can share a round and a moment. Only the uses with a
  // position are drawn, and while a place is pointed at or kept, only that place's uses.
  const placed = (ability?.row.uses ?? []).map((use, index) => ({ use, index }))
    .filter(({ use }) => use.cast_position && (!active || placeOfUse(use) === active));
  const playerName = view?.player?.name?.trim() || "The player";

  function closeList(key: number) {
    setOpen(undefined);
    document.getElementById(stackId(key))?.focus();
  }

  function marks(projection: MapProjection) {
    if (!ability) return null;
    const stacks = stacksOf(placed, projection);
    const opened = open?.row === ability.row ? stacks.find((stack) => stack.key === open.key && stack.uses.length > 1) : undefined;
    return (
      <g className="utility-marks" data-stale={state.stale || undefined}>
        {stacks.map((stack) => {
          const [{ use }] = stack.uses;
          const many = stack.uses.length > 1;
          const expanded = stack === opened;
          return (
            <foreignObject key={stack.key} x={stack.x - MARK_SIZE / 2} y={stack.y - MARK_SIZE / 2}
              width={MARK_SIZE} height={MARK_SIZE} overflow="visible">
              {many ? (
                <button id={stackId(stack.key)} type="button" className="utility-mark" data-team={team}
                  aria-label={`${stackLabel(ability, stack)}. Show them`} title={`${stackLabel(ability, stack)}. Show them`}
                  aria-expanded={expanded} aria-controls={expanded ? `${stackId(stack.key)}-list` : undefined}
                  onClick={() => setOpen(expanded ? undefined : { row: ability.row, key: stack.key })}
                  onKeyDown={(event: KeyboardEvent) => expanded && event.key === "Escape" && closeList(stack.key)}>
                  <AbilityIcon info={ability.info} letters />
                  <span className="utility-mark-count">{stack.uses.length}</span>
                </button>
              ) : (
                <button type="button" className="utility-mark" data-team={team}
                  aria-label={markLabel(ability, use)} title={markLabel(ability, use)} onClick={() => watchUse(watch, use)}>
                  <AbilityIcon info={ability.info} letters />
                </button>
              )}
            </foreignObject>
          );
        })}
        {opened && <StackList stack={opened} ability={ability} watch={watch} close={() => closeList(opened.key)} />}
      </g>
    );
  }

  // The key explains the marks, so it shows only when there are marks to explain. It sits in the map's notices row.
  const key = ability && placed.length
    ? `Each mark is where ${playerName} stood when using ${ability.info.name}, not where it landed. Click one to watch it.`
    : undefined;
  return (
    <div className="review-map-content">
      {getMapByName(game.map)
        ? (
          <MapView mapName={game.map} timeline={emptyTimeline} at={emptyTime} coachTeamId="" showPlayers={false}
            notices={key && <span className="utility-key">{key}</span>}>
            {(projection) => <>{marks(projection)}{children?.(projection)}</>}
          </MapView>
        )
        : <div className="review-map-notices"><p>{game.map ? `Map unavailable for ${game.map}.` : "Map name unavailable."}</p></div>}
    </div>
  );
}
