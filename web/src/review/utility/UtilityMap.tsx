import type { components } from "../../api/schema";
import { getMapByName, MapView, type MapLayer } from "../../map";
import type { MapProjection } from "../../map/projection";
import { watchLeadSeconds } from "../stats/duelsGrid";
import { AbilityIcon } from "./AbilityIcon";
import { placeOfUse, type AbilityUse, type UtilityState } from "./useUtilityState";
import { clock, placeLabel } from "./utilityText";
import { utilityView, type AbilityChoice } from "./utilityView";
import "./utility.css";

type Team = components["schemas"]["Team"];

// The prototype's 30px mark on a map about 700px tall, in the map's 1024 units.
export const MARK_SIZE = 44;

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

interface UtilityMapProps {
  game: components["schemas"]["Game"];
  coachTeam: Team | undefined;
  opponentTeam: Team | undefined;
  state: UtilityState;
  watch: (roundNumber: number, seconds: number) => void;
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
  // Each use keeps its place in the answer as its key: two uses can share a round and a moment.
  const placed = (ability?.row.uses ?? []).map((use, index) => ({ use, key: index })).filter(({ use }) => use.cast_position);
  // The marks of the chosen place are drawn last, so they sit on top.
  const ordered = active
    ? [...placed].sort((a, b) => Number(placeOfUse(a.use) === active) - Number(placeOfUse(b.use) === active))
    : placed;
  const playerName = view?.player?.name?.trim() || "The player";

  function marks(projection: MapProjection) {
    if (!ability) return null;
    return (
      <g className="utility-marks" data-stale={state.stale || undefined}>
        {ordered.map(({ use, key }) => {
          const { x, y } = projection.project(use.cast_position!);
          const mark = !active ? "rest" : placeOfUse(use) === active ? "on" : "off";
          return (
            <foreignObject key={key} x={x - MARK_SIZE / 2} y={y - MARK_SIZE / 2}
              width={MARK_SIZE} height={MARK_SIZE} overflow="visible">
              <button type="button" className="utility-mark" data-team={team} data-state={mark}
                aria-label={markLabel(ability, use)} title={markLabel(ability, use)}
                onClick={() => watch(use.round_number, Math.max(0, use.seconds - watchLeadSeconds))}>
                <AbilityIcon info={ability.info} letters />
              </button>
            </foreignObject>
          );
        })}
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
