import { useRef } from "react";
import type Konva from "konva";
import { Circle, Group, Line, Text } from "react-konva";
import { useBoardGeometry } from "@/board/stage/boardView";
import { ScreenAnchor } from "@/board/stage/ScreenAnchor";
import type { Player } from "@/contract/match-timeline";
import { useClockFrame } from "../clock/useClock";
import { DEATH_FADE_MS } from "../engine/events";
import { playerStateAt } from "../engine/playerState";
import type { RoundIndex } from "../engine/roundIndex";
import { agentIconUrl, agentInfoOf, useIcon } from "./agentIcons";
import { initialsOf } from "./initials";
import { MARKER_OUTLINE } from "./sideColors";

/** Screen pixels. The ring is the team colour; the disc inside is the agent icon or the initials. */
const RING_RADIUS = 14;
const DISC_RADIUS = 11;
const FONT =
  'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

export interface PlayerDotProps {
  player: Player;
  round: RoundIndex;
  /** Colour for this player's side in this round. */
  color: string;
  hidden: boolean;
  showLabel: boolean;
}

/**
 * One player on the map. Its position and look change on every clock frame, written straight to the Konva nodes: ten
 * dots move at the display's frame rate and React renders only when something structural changes (round, toggles,
 * an icon arriving).
 */
export function PlayerDot({ player, round, color, hidden, showLabel }: PlayerDotProps) {
  const { gameToStage } = useBoardGeometry();
  const outer = useRef<Konva.Group>(null);
  const alive = useRef<Konva.Group>(null);
  const unknown = useRef<Konva.Group>(null);
  const dead = useRef<Konva.Group>(null);

  const agent = agentInfoOf(player);
  const icon = useIcon(agentIconUrl(agent));
  const discText = initialsOf(agent?.name ?? player.agent?.name ?? player.name);

  useClockFrame((tMs) => {
    const group = outer.current;
    if (!group || !alive.current || !unknown.current || !dead.current) return;
    const state = hidden ? null : playerStateAt(round, player.id, tMs);

    let point = null;
    let showAlive = false;
    let showUnknown = false;
    let showDead = false;
    let deadOpacity = 1;
    if (state?.status === "alive" && state.position) {
      point = state.position;
      showAlive = true;
    } else if (state?.status === "unknown" && state.lastKnown) {
      point = state.lastKnown;
      showUnknown = true;
    } else if (state?.status === "dead" && state.position && state.diedAtMs !== null) {
      point = state.position;
      deadOpacity = 1 - (tMs - state.diedAtMs) / DEATH_FADE_MS;
      showDead = deadOpacity > 0.01;
    }

    group.visible(point !== null && (showAlive || showUnknown || showDead));
    if (point) group.position(gameToStage(point));
    alive.current.visible(showAlive);
    unknown.current.visible(showUnknown);
    dead.current.visible(showDead);
    if (showDead) dead.current.opacity(deadOpacity);
    group.getLayer()?.batchDraw();
  });

  const iconScale = icon ? (DISC_RADIUS * 2) / Math.min(icon.width, icon.height) : 1;

  return (
    <Group ref={outer} visible={false} listening={false}>
      <ScreenAnchor x={0} y={0} listening={false}>
        <Group ref={alive} visible={false}>
          <Circle radius={RING_RADIUS} fill={MARKER_OUTLINE} stroke={color} strokeWidth={3} />
          {icon ? (
            <Circle
              radius={DISC_RADIUS}
              fillPatternImage={icon as unknown as HTMLImageElement}
              fillPatternScale={{ x: iconScale, y: iconScale }}
              fillPatternOffset={{ x: icon.width / 2, y: icon.height / 2 }}
              fillPatternRepeat="no-repeat"
            />
          ) : (
            <>
              <Circle radius={DISC_RADIUS} fill={color} />
              <Text
                text={discText}
                x={-DISC_RADIUS}
                y={-DISC_RADIUS}
                width={DISC_RADIUS * 2}
                height={DISC_RADIUS * 2}
                align="center"
                verticalAlign="middle"
                fontFamily={FONT}
                fontStyle="700"
                fontSize={11}
                fill={MARKER_OUTLINE}
              />
            </>
          )}
          {showLabel ? (
            <Text
              text={player.name}
              x={-40}
              y={RING_RADIUS + 3}
              width={80}
              align="center"
              fontFamily={FONT}
              fontStyle="600"
              fontSize={11}
              fill="#f4f6fa"
              stroke={MARKER_OUTLINE}
              strokeWidth={3}
              fillAfterStrokeEnabled
              lineJoin="round"
              wrap="none"
              ellipsis
            />
          ) : null}
        </Group>

        {/* Position not known: a faint hollow ring at the last known place with a "?", never a live-looking dot. */}
        <Group ref={unknown} visible={false} opacity={0.8}>
          <Circle
            radius={RING_RADIUS - 2}
            fill="rgb(11 14 19 / 35%)"
            stroke={color}
            strokeWidth={2}
            dash={[3, 3]}
          />
          <Text
            text="?"
            x={-DISC_RADIUS}
            y={-DISC_RADIUS}
            width={DISC_RADIUS * 2}
            height={DISC_RADIUS * 2}
            align="center"
            verticalAlign="middle"
            fontFamily={FONT}
            fontStyle="700"
            fontSize={14}
            fill={color}
          />
        </Group>

        {/* Death: a small X that fades out. */}
        <Group ref={dead} visible={false}>
          <Line points={[-6, -6, 6, 6]} stroke={MARKER_OUTLINE} strokeWidth={5} lineCap="round" />
          <Line points={[-6, 6, 6, -6]} stroke={MARKER_OUTLINE} strokeWidth={5} lineCap="round" />
          <Line points={[-6, -6, 6, 6]} stroke={color} strokeWidth={2.5} lineCap="round" />
          <Line points={[-6, 6, 6, -6]} stroke={color} strokeWidth={2.5} lineCap="round" />
        </Group>
      </ScreenAnchor>
    </Group>
  );
}
