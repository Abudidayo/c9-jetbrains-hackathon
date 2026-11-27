import { useRef } from "react";
import type Konva from "konva";
import { Line } from "react-konva";
import { useBoardGeometry } from "@/board/stage/boardView";
import type { Player } from "@/contract/match-timeline";
import { useClockFrame } from "../clock/useClock";
import { TRAIL_MS } from "../engine/events";
import { playerStateAt } from "../engine/playerState";
import type { RoundIndex } from "../engine/roundIndex";
import { trailPoints } from "../engine/sampling";

export interface PlayerTrailProps {
  player: Player;
  round: RoundIndex;
  color: string;
  hidden: boolean;
}

/** The last couple of seconds of a player's path, behind the dot. Only shown while they are alive and tracked. */
export function PlayerTrail({ player, round, color, hidden }: PlayerTrailProps) {
  const { gameToStage } = useBoardGeometry();
  const line = useRef<Konva.Line>(null);

  useClockFrame((tMs) => {
    const node = line.current;
    if (!node) return;
    const track = round.tracks.get(player.id);
    const state = hidden || !track ? null : playerStateAt(round, player.id, tMs);
    if (!track || state?.status !== "alive" || !state.position) {
      node.visible(false);
    } else {
      const flat = trailPoints(track, tMs, TRAIL_MS, state.position);
      const points: number[] = [];
      for (let i = 0; i < flat.length; i += 2) {
        const p = gameToStage({ x: flat[i]!, y: flat[i + 1]! });
        points.push(p.x, p.y);
      }
      node.points(points);
      node.visible(points.length >= 4);
    }
    node.getLayer()?.batchDraw();
  });

  return (
    <Line
      ref={line}
      points={[]}
      stroke={color}
      strokeWidth={3}
      strokeScaleEnabled={false}
      opacity={0.5}
      lineCap="round"
      lineJoin="round"
      visible={false}
      listening={false}
    />
  );
}
