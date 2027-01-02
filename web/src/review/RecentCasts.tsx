import { isPlacedAway, isToxicScreen, screenDeploys } from "../map/abilities";
import { useMemo } from "react";
import { timestampMicros } from "../api/timestamps";
import { abilityInfo } from "../map";
import type { Timeline } from "../map/frame";
import { playerName } from "../map/playerDisplay";
import { MAP_SIZE, type MapProjection } from "../map/projection";
import { useBoardScale } from "../map/zoom";
import { AbilityIcon } from "./utility/AbilityIcon";
import { isTurret } from "./turret/turrets";
import { CastDirection } from "./utility/CastDirection";

// How long a cast's tag stays, in seconds. Only a Toxic Screen sent out stays for the round.
export const SECONDS_VISIBLE = 3;
const HEIGHT = 36;

interface RecentCastsProps {
  timeline: Timeline;
  start: number;
  seconds: number;
  coachTeamId: string;
  view: MapProjection;
}

/** What a cast's tag says to a screen reader. Utility placed away acted somewhere the feed does not record. */
function castLabel(name: string, ability: string, afar: boolean) {
  return afar
    ? `${name} used ${ability} from here; where it was placed is not in the data`
    : `${name} used ${ability} here`;
}

/**
 * Replay-time markers, anchored to the player at cast time. Their lifetime is not the duration of an effect. Utility
 * placed away from the player, from afar (Astra's stars, Brimstone's and Omen's smokes) or at a spot they aimed at (an
 * Arc Rose through a wall, a Trapwire), gets a dashed tag and no ripple: it never acted where the player stood. Only the
 * use that sent a Toxic Screen out stays for the round (`screenDeploys`).
 */
export function RecentCasts({ timeline, start, seconds, coachTeamId, view }: RecentCastsProps) {
  const casts = useMemo(() => {
    const players = new Map((timeline.players ?? []).map(player => [player.player_id, player]));
    const roster = new Map(timeline.roster?.map(player => [player.player_id, player]));
    const deploys = screenDeploys(timeline);
    return (timeline.events ?? []).flatMap((cast, index) => {
      if (cast.kind !== "cast" || !cast.cast_position || !cast.time_recorded) return [];
      // The persistent Turret mark already shows this cast below the player portraits.
      if (isTurret(cast.ability_id)) return [];
      const player = players.get(cast.player_id);
      const known = player ?? roster.get(cast.player_id);
      const team = !known?.team_id ? undefined : known.team_id === coachTeamId ? "coach" : "opponent";
      return [{
        index, cast, team, name: playerName(known?.name), at: timestampMicros(cast.at), persistent: deploys.has(cast),
        point: view.project(cast.cast_position), info: abilityInfo(player?.agent ?? null, cast.ability_id),
      }];
    }).sort((a, b) => a.at - b.at);
  }, [timeline, coachTeamId, view]);

  // Zoomed in, a tag grows gently on screen and keeps off the edges of the part of the map in sight (D-067).
  const { mark, visible: edges } = useBoardScale();
  const height = HEIGHT * mark;
  const left = edges.x;
  const top = edges.y;
  const right = edges.x + edges.width;
  const bottom = edges.y + edges.height;
  const part = edges.width < MAP_SIZE || edges.height < MAP_SIZE;
  const now = start + Math.round(seconds * 1_000_000);
  const occupied: { x: number; y: number; width: number }[] = [];
  const visible = casts.flatMap(({ index, cast, name, team, info, point, at, persistent }) => {
    const age = (now - at) / 1_000_000;
    const compact = age >= SECONDS_VISIBLE;
    if (age < 0 || (compact && !persistent)) return [];
    // A cast out of sight (outside a snapshot's box, or off the part of a zoomed map shown) has no tag: pulled in to
    // the edge, it would name a use where it never happened.
    if (part && (point.x < left || point.x > right || point.y < top || point.y > bottom)) return [];
    const width = (compact ? HEIGHT : Math.min(208, 52 + info.name.length * 9)) * mark;
    const x = Math.min(right - width, Math.max(left, point.x - width / 2));
    // Stack simultaneous uses at the same spot instead of drawing them over one another.
    const above = point.y > (top + bottom) / 2;
    const gap = (compact ? 12 : 38) * mark;
    let y = above ? point.y - height - gap : point.y + gap;
    const step = above ? -height - 4 * mark : height + 4 * mark;
    while (y + step >= top && y + step + height <= bottom && occupied.some(other =>
      x < other.x + other.width && x + width > other.x && Math.abs(y - other.y) < height)) y += step;
    occupied.push({ x, y, width });
    const wall = isToxicScreen(cast.ability_id);
    const afar = isPlacedAway(cast.ability_id);
    return [{ index, cast, name, team, info, point, age, x, y, width, wall, afar, compact, persistent,
      opacity: persistent ? (compact ? 0.85 : 1) : Math.min(1, SECONDS_VISIBLE - age) }];
  });

  // Paint all connectors beneath the labels so simultaneous casts never put a line through another name.
  return (
    <g className="recent-casts" pointerEvents="none">
      {/* A separate image keeps the reach description accessible alongside the named cast marker. */}
      {visible.map(({ index, cast, persistent }) => persistent && <CastDirection key={index} cast={cast} view={view} />)}
      {visible.map(({ index, name, team, info, point, age, x, y, width, wall, afar, opacity }) => (
        <g key={index} role="img" aria-label={castLabel(name, info.name, afar)}
          data-team={team} opacity={opacity}>
          <g className="cast-pin" data-wall={wall || undefined} data-afar={afar || undefined}>
            <line x1={point.x} y1={point.y} x2={x + width / 2} y2={y + height / 2} stroke="currentColor"
              strokeWidth={2 * mark} strokeDasharray={afar ? `${5 * mark} ${4 * mark}` : undefined} />
            <circle cx={point.x} cy={point.y} r={6 * mark} fill="currentColor" stroke="var(--map-floor)" strokeWidth={2 * mark} />
            {/* The ripple says "something happened here", so utility placed away has none. */}
            {!afar && <circle cx={point.x} cy={point.y} r={(27 + Math.min(1, age) * 23) * mark} fill="none"
              stroke="currentColor" strokeWidth={4 * mark} opacity={Math.max(0, 1 - age)} />}
          </g>
        </g>
      ))}
      {visible.map(({ index, team, info, x, y, width, wall, afar, opacity, compact }) => (
        // Drawn at its own size and scaled as a whole, so what is inside the tag scales with it.
        <foreignObject key={index} x={x / mark} y={y / mark} width={width / mark} height={HEIGHT} transform={mark === 1 ? undefined : `scale(${mark})`}
          data-team={team} className="cast-pin" data-wall={wall || undefined} data-afar={afar || undefined}
          opacity={opacity} aria-hidden="true">
          <div className="cast-chip" data-compact={compact || undefined}>
            <AbilityIcon info={info} letters />{!compact && <span>{info.name}</span>}
          </div>
        </foreignObject>
      ))}
    </g>
  );
}
