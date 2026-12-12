import { useMemo } from "react";
import { timestampMicros } from "../api/timestamps";
import type { RoundFrame, Timeline } from "../map/frame";
import { PORTRAIT_SIZE } from "../map/layout";
import { playerName } from "../map/playerDisplay";
import type { MapProjection } from "../map/projection";

// As in the prototype: a kill shows for five seconds of the round and grows fainter until then.
const SHOWN_SECONDS = 5;
const FADE_SECONDS = 6;
const HEAD_LENGTH = 7.8;
// Closer together than this, the dots at the two places would cover the arrow.
const CRAMPED = 18;

interface KillLinesProps {
  timeline: Timeline;
  frameAt: (at: string) => RoundFrame;
  /** The round's start, in microseconds. */
  start: number;
  seconds: number;
  coachTeamId: string;
  view: MapProjection;
}

/** A line from each recent killer's place to where the player they killed died, in the colour of the killer's icon. */
export function KillLines({ timeline, frameAt, start, seconds, coachTeamId, view }: KillLinesProps) {
  // The places where the map shows both players at the moment of the kill. The line stays there when they move on.
  const kills = useMemo(() => (timeline.events ?? []).flatMap(event => {
    if (event.kind !== "kill") return [];
    const { players } = frameAt(event.at);
    const killer = players.find(player => player.player_id === event.killer_id);
    const victim = players.find(player => player.player_id === event.victim_id);
    if (!killer?.position || !victim?.position) return [];
    const from = view.project(killer.position);
    const to = view.project(victim.position);
    return [{
      at: timestampMicros(event.at), to, team: killer.team_id === coachTeamId ? "coach" : "opponent",
      label: `${playerName(killer.name)} killed ${playerName(victim.name)}`,
      length: Math.hypot(to.x - from.x, to.y - from.y),
      angle: Math.atan2(to.y - from.y, to.x - from.x) * 180 / Math.PI,
    }];
  }), [timeline, frameAt, coachTeamId, view]);
  // The moment the map shows, to the microsecond.
  const now = start + Math.round(seconds * 1_000_000);

  return (
    <g className="review-kills">
      {kills.map(({ at, to, team, label, length, angle }, index) => {
        const age = (now - at) / 1_000_000;
        // Two players at the very same place leave no direction to draw.
        if (age < 0 || age >= SHOWN_SECONDS || length === 0) return null;
        // The line ends where the portraits begin. Portraits this close move aside, so there it joins the two places.
        // With no room between their dots, a larger head in the middle sticks out from under them.
        const headScale = length < CRAMPED ? 1.8 : 1;
        const gap = length < CRAMPED ? (length - HEAD_LENGTH * headScale) / 2 : 5;
        const [first, last] = length < PORTRAIT_SIZE ? [gap, gap] : [PORTRAIT_SIZE / 2 - 4, PORTRAIT_SIZE / 2 + 1];
        return (
          <g key={index} role="img" aria-label={label} data-team={team} opacity={1 - age / FADE_SECONDS}
            transform={`translate(${to.x} ${to.y}) rotate(${angle})`}>
            <path className="review-kill-line" d={`M${first - length} 0H${-last}`} />
            <path className="review-kill-head" d={`M0 0l${-HEAD_LENGTH} 4.5v-9z`}
              transform={`translate(${-last}) scale(${headScale})`} />
          </g>
        );
      })}
    </g>
  );
}
