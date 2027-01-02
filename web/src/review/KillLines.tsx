import { useContext, useMemo } from "react";
import { timestampMicros } from "../api/timestamps";
import type { PlayerIcon } from "../map";
import { AppearanceContext, iconScale } from "../map/appearance";
import type { RoundFrame, Timeline } from "../map/frame";
import { PORTRAIT_SIZE } from "../map/layout";
import { playerName } from "../map/playerDisplay";
import type { Movement } from "../map/movement";
import type { MapProjection } from "../map/projection";
import { useBoardScale } from "../map/zoom";

type Point = { x: number; y: number };
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

// As in the prototype: a kill shows for five seconds of the round and grows fainter until then.
const SHOWN_SECONDS = 5;
const FADE_SECONDS = 6;
const HEAD_LENGTH = 7.8;
// Where the place of death has no icon over it, the arrow stops this short of it.
const DOT_GAP = 5;
// Closer together than this, the arrow has no room for a line, so it is only a larger head between the two places.
const CRAMPED = 18;

interface KillLinesProps {
  timeline: Timeline;
  frameAt: (at: string, movement?: Movement) => RoundFrame;
  /** The round's start, in microseconds. */
  start: number;
  seconds: number;
  coachTeamId: string;
  view: MapProjection;
  /** Where the map shows the players now. */
  icons: readonly PlayerIcon[];
}

/**
 * How far before the place of death (`to`) the arrow ends: just short of it, or before the dead player's icon. `mark`
 * is how much the marks are scaled on the board for the zoom.
 */
function headGap(icon: PlayerIcon | undefined, to: Point, length: number, angle: number, portrait: number, mark: number) {
  const dotGap = DOT_GAP * mark;
  // A player who was revived and walks on takes their icon with them, but the arrow stays. Closer than an icon, the two
  // faces overlap, so there is no edge to stop at.
  if (!icon || length < portrait || distance(icon, to) > dotGap) return dotGap;
  const x = to.x - icon.x;
  const y = to.y - icon.y;
  // The middle of the icon lies this far back along the arrow, and this far beside it.
  const back = x * Math.cos(angle) + y * Math.sin(angle);
  const beside = y * Math.cos(angle) - x * Math.sin(angle);
  const half = Math.sqrt(Math.max(0, (portrait / 2 + mark) ** 2 - beside ** 2));
  const onTheWay = half > 0 && back + half > dotGap && back - half < length;
  return onTheWay ? back + half : dotGap;
}

/** A line from each recent killer's place to where the player they killed died, in the colour of the killer's icon. */
export function KillLines({ timeline, frameAt, start, seconds, coachTeamId, view, icons }: KillLinesProps) {
  const { icons: iconSize, movement } = useContext(AppearanceContext);
  // Zoomed in, the faces and the arrows grow gently on screen (D-067).
  const { mark } = useBoardScale();
  const portrait = PORTRAIT_SIZE * iconScale[iconSize] * mark;
  // The places where the map shows both players at the moment of the kill. The line stays there when they move on.
  const kills = useMemo(() => (timeline.events ?? []).flatMap(event => {
    if (event.kind !== "kill") return [];
    const { players } = frameAt(event.at, movement);
    const killer = players.find(player => player.player_id === event.killer_id);
    const victim = players.find(player => player.player_id === event.victim_id);
    if (!killer?.position || !victim?.position) return [];
    const from = view.project(killer.position);
    const to = view.project(victim.position);
    return [{
      at: timestampMicros(event.at), to, victimId: victim.player_id,
      team: killer.team_id === coachTeamId ? "coach" : "opponent",
      label: `${playerName(killer.name)} killed ${playerName(victim.name)}`,
      length: distance(from, to),
      angle: Math.atan2(to.y - from.y, to.x - from.x),
    }];
  }), [timeline, frameAt, coachTeamId, view, movement]);
  // The moment the map shows, to the microsecond.
  const now = start + Math.round(seconds * 1_000_000);

  return (
    <g className="review-kills">
      {kills.map(({ at, to, victimId, team, label, length, angle }, index) => {
        const age = (now - at) / 1_000_000;
        // Two players at the very same place leave no direction to draw.
        if (age < 0 || age >= SHOWN_SECONDS || length === 0) return null;
        // The line begins under the edge of the killer's icon. Closer than an icon, the faces overlap, so it begins just
        // off the killer's place.
        const first = length < portrait ? DOT_GAP * mark : portrait / 2 - 4 * mark;
        const gap = headGap(icons.find(({ player }) => player.player_id === victimId), to, length, angle, portrait, mark);
        // With no room for a line, a larger head in the middle sticks out from under the faces.
        const cramped = length < CRAMPED * mark && gap === DOT_GAP * mark;
        const headScale = (cramped ? 1.8 : 1) * mark;
        const last = cramped ? (length - HEAD_LENGTH * headScale) / 2 : gap;
        return (
          <g key={index} role="img" aria-label={label} data-team={team} opacity={1 - age / FADE_SECONDS}
            transform={`translate(${to.x} ${to.y}) rotate(${angle * 180 / Math.PI})`}>
            {length - first > last && <path className="review-kill-line" d={`M${first - length} 0H${-last}`} />}
            <path className="review-kill-head" d={`M0 0l${-HEAD_LENGTH} 4.5v-9z`}
              transform={`translate(${-last}) scale(${headScale})`} />
          </g>
        );
      })}
    </g>
  );
}
