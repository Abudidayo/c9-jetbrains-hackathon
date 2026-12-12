import { useMemo } from "react";
import type { RoundFrame, Timeline } from "../map/frame";
import { PORTRAIT_SIZE } from "../map/layout";
import type { MapProjection } from "../map/projection";
import { secondsFrom } from "./roundClock";

// As in the prototype: a kill shows for five seconds of the round and grows fainter until then.
const SHOWN_SECONDS = 5;
const FADE_SECONDS = 6;

interface KillLinesProps {
  timeline: Timeline;
  frameAt: (at: string) => RoundFrame;
  /** The round's start, in microseconds. */
  start: number;
  seconds: number;
  coachTeamId: string;
  view: MapProjection;
}

/** A line from where each recent killer stood to where the player they killed died, in the killer's team colour. */
export function KillLines({ timeline, frameAt, start, seconds, coachTeamId, view }: KillLinesProps) {
  // Both players' places at the kill. The line stays there when they move on.
  const kills = useMemo(() => (timeline.events ?? []).flatMap(event => {
    if (event.kind !== "kill") return [];
    const { players } = frameAt(event.at);
    const killer = players.find(player => player.player_id === event.killer_id);
    const victim = players.find(player => player.player_id === event.victim_id);
    if (!killer?.position || !victim?.position) return [];
    const from = view.project(killer.position);
    const to = view.project(victim.position);
    return [{
      at: secondsFrom(start, event.at), to, team: killer.team_id === coachTeamId ? "coach" : "opponent",
      length: Math.hypot(to.x - from.x, to.y - from.y),
      angle: Math.atan2(to.y - from.y, to.x - from.x) * 180 / Math.PI,
    }];
  }), [timeline, frameAt, start, coachTeamId, view]);

  return (
    // The list of events under the map says the same for screen readers.
    <g className="review-kills" aria-hidden="true">
      {kills.map(({ at, to, team, length, angle }, index) => {
        const age = seconds - at;
        // The line ends where the portraits begin. Portraits this close move aside, so there it joins the two places.
        const [first, last] = length < PORTRAIT_SIZE ? [5, 5] : [PORTRAIT_SIZE / 2 - 4, PORTRAIT_SIZE / 2 + 1];
        if (age < 0 || age >= SHOWN_SECONDS || length < first + last) return null;
        return (
          <g key={index} data-team={team} opacity={1 - age / FADE_SECONDS}
            transform={`translate(${to.x} ${to.y}) rotate(${angle})`}>
            <path className="review-kill-line" d={`M${first - length} 0H${-last}`} />
            <path className="review-kill-head" d={`M${-last} 0l-7.8 4.5v-9z`} />
          </g>
        );
      })}
    </g>
  );
}
