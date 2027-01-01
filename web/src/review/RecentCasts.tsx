import { isPlacedAway, isToxicScreen, screenDeploys } from "../map/abilities";
import { useMemo } from "react";
import { timestampMicros } from "../api/timestamps";
import { abilityInfo } from "../map";
import type { Timeline } from "../map/frame";
import { playerName } from "../map/playerDisplay";
import { MAP_SIZE, type MapProjection } from "../map/projection";
import { AbilityIcon } from "./utility/AbilityIcon";
import { isTurret } from "./turret/turrets";
import { CastDirection } from "./utility/CastDirection";

const SECONDS_VISIBLE = 3;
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

  const now = start + Math.round(seconds * 1_000_000);
  const occupied: { x: number; y: number; width: number }[] = [];
  const visible = casts.flatMap(({ index, cast, name, team, info, point, at, persistent }) => {
    const age = (now - at) / 1_000_000;
    const compact = age >= SECONDS_VISIBLE;
    if (age < 0 || (compact && !persistent)) return [];
    const width = compact ? HEIGHT : Math.min(208, 52 + info.name.length * 9);
    const x = Math.min(MAP_SIZE - width, Math.max(0, point.x - width / 2));
    // Stack simultaneous uses at the same spot instead of drawing them over one another.
    const above = point.y > MAP_SIZE / 2;
    const gap = compact ? 12 : 38;
    let y = above ? point.y - HEIGHT - gap : point.y + gap;
    const step = above ? -HEIGHT - 4 : HEIGHT + 4;
    while (y + step >= 0 && y + step + HEIGHT <= MAP_SIZE && occupied.some(other =>
      x < other.x + other.width && x + width > other.x && Math.abs(y - other.y) < HEIGHT)) y += step;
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
            <line x1={point.x} y1={point.y} x2={x + width / 2} y2={y + HEIGHT / 2} stroke="currentColor" strokeWidth="2"
              strokeDasharray={afar ? "5 4" : undefined} />
            <circle cx={point.x} cy={point.y} r="6" fill="currentColor" stroke="var(--map-floor)" strokeWidth="2" />
            {/* The ripple says "something happened here", so utility placed away has none. */}
            {!afar && <circle cx={point.x} cy={point.y} r={27 + Math.min(1, age) * 23} fill="none"
              stroke="currentColor" strokeWidth="4" opacity={Math.max(0, 1 - age)} />}
          </g>
        </g>
      ))}
      {visible.map(({ index, team, info, x, y, width, wall, afar, opacity, compact }) => (
        <foreignObject key={index} x={x} y={y} width={width} height={HEIGHT}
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
