import { useCallback, useEffect, useRef, useState } from "react";
import type Konva from "konva";
import { Circle, Group, Label, Line, Rect, Tag, Text } from "react-konva";
import { pointerTracker } from "@/board/stage/pointerTracker";
import { useBoardGeometry } from "@/board/stage/boardView";
import { ScreenAnchor } from "@/board/stage/ScreenAnchor";
import { localToScreen } from "@/board/stage/viewMath";
import type { MatchTimeline } from "@/contract/match-timeline";
import { getAbility, mapImagesEnabled } from "@/maps";
import { useAppStore } from "@/store";
import { playbackClock } from "../clock/playbackClock";
import { useClockFrame, useClockSelector } from "../clock/useClock";
import { agentNameOf, visibleMapEvents } from "../engine/events";
import { eventOpacity } from "./eventOpacity";
import { getMatchIndex, sideOfTeam, type RoundIndex } from "../engine/roundIndex";
import type { RoundEvent, RoundEventType } from "../engine/types";
import { agentInfoOf, useIcon } from "./agentIcons";
import { EVENT_COLORS, MARKER_OUTLINE, sideColor } from "./sideColors";

const FONT =
  'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
/** How long the ring around a new event pulses, in ms. */
const PULSE_MS = 900;
/** Pointer distance in screen pixels that counts as hovering a cast marker. */
const HOVER_RADIUS = 16;

const sameEvents = (a: readonly RoundEvent[], b: readonly RoundEvent[]) =>
  a.length === b.length && a.every((event, i) => event === b[i]);

/** The events of the given types that are on the map now. Re-renders only when the set changes. */
function useMapEvents(round: RoundIndex, types: readonly RoundEventType[]): readonly RoundEvent[] {
  const select = useCallback(
    (tMs: number) => visibleMapEvents(round, tMs).filter((event) => types.includes(event.type)),
    [round, types],
  );
  return useClockSelector(select, sameEvents);
}

interface MarkerContext {
  match: MatchTimeline;
  round: RoundIndex;
}

function sideColorOf({ match, round }: MarkerContext, playerId: string | null): string {
  const player = playerId ? getMatchIndex(match).playerById.get(playerId) : undefined;
  return sideColor(player ? sideOfTeam(round.round, player.team_id) : "attacker");
}

// --- kills -------------------------------------------------------------------------------------------------------

const KILL_TYPES: readonly RoundEventType[] = ["kill"];

function KillLine({ event, context }: { event: RoundEvent; context: MarkerContext }) {
  const { gameToStage } = useBoardGeometry();
  const group = useRef<Konva.Group>(null);
  const from = gameToStage(event.position!);
  const to = gameToStage(event.victimPosition!);
  const color = sideColorOf(context, event.playerId);

  useClockFrame((tMs) => {
    group.current?.opacity(eventOpacity(tMs - event.tMs));
    group.current?.getLayer()?.batchDraw();
  });

  return (
    <Group ref={group} listening={false}>
      <Line
        points={[from.x, from.y, to.x, to.y]}
        stroke={MARKER_OUTLINE}
        strokeWidth={4}
        strokeScaleEnabled={false}
        lineCap="round"
      />
      <Line
        points={[from.x, from.y, to.x, to.y]}
        stroke={color}
        strokeWidth={2}
        strokeScaleEnabled={false}
        lineCap="round"
      />
      <ScreenAnchor x={from.x} y={from.y} listening={false}>
        <Circle radius={3.5} fill={color} stroke={MARKER_OUTLINE} strokeWidth={1.5} />
      </ScreenAnchor>
    </Group>
  );
}

export function KillLines({ context }: { context: MarkerContext }) {
  const events = useMapEvents(context.round, KILL_TYPES);
  return events.map((event) => <KillLine key={event.index} event={event} context={context} />);
}

// --- spike -------------------------------------------------------------------------------------------------------

const SPIKE_TYPES: readonly RoundEventType[] = ["plant", "defuse"];

function SpikeMarker({ event }: { event: RoundEvent }) {
  const { gameToStage } = useBoardGeometry();
  const ring = useRef<Konva.Circle>(null);
  const at = gameToStage(event.position!);
  const color = event.type === "plant" ? EVENT_COLORS.plant : EVENT_COLORS.defuse;
  const letter = event.type === "plant" ? (event.site ?? "P") : "D";

  useClockFrame((tMs) => {
    const node = ring.current;
    if (!node) return;
    const age = tMs - event.tMs;
    node.visible(age >= 0 && age < PULSE_MS * 1.5);
    const u = Math.min(1, Math.max(0, age / (PULSE_MS * 1.5)));
    node.radius(12 + 18 * u);
    node.opacity(0.9 * (1 - u));
    node.getLayer()?.batchDraw();
  });

  return (
    <ScreenAnchor x={at.x} y={at.y} listening={false}>
      <Circle ref={ring} radius={12} stroke={color} strokeWidth={2} visible={false} />
      <Rect
        width={15}
        height={15}
        offsetX={7.5}
        offsetY={7.5}
        rotation={45}
        cornerRadius={3}
        fill={color}
        stroke={MARKER_OUTLINE}
        strokeWidth={2}
      />
      <Text
        text={letter}
        x={-9}
        y={-9}
        width={18}
        height={18}
        align="center"
        verticalAlign="middle"
        fontFamily={FONT}
        fontStyle="800"
        fontSize={11}
        fill={MARKER_OUTLINE}
      />
    </ScreenAnchor>
  );
}

export function SpikeMarkers({ context }: { context: MarkerContext }) {
  const events = useMapEvents(context.round, SPIKE_TYPES);
  return events.map((event) => <SpikeMarker key={event.index} event={event} />);
}

// --- casts -------------------------------------------------------------------------------------------------------

const CAST_TYPES: readonly RoundEventType[] = ["ability_cast"];
const SLOT_KEYS: Record<string, string> = { Grenade: "C", Ability1: "Q", Ability2: "E", Ultimate: "X" };
const CAST_RADIUS = 11;

function castLabel(context: MarkerContext, event: RoundEvent): string {
  const agent = agentNameOf(context.match, event.playerId);
  const ability = event.ability?.name ?? event.ability?.slot ?? "ability";
  return `${agent} ${ability} - cast from here`;
}

/** An ability cast: the icon at the CASTER's position (where they stood), with a ring pulse. Never a landing spot. */
function CastMarker({
  event,
  context,
  hovered,
}: {
  event: RoundEvent;
  context: MarkerContext;
  hovered: boolean;
}) {
  const { gameToStage } = useBoardGeometry();
  const group = useRef<Konva.Group>(null);
  const ring = useRef<Konva.Circle>(null);
  const at = gameToStage(event.position!);
  const color = sideColorOf(context, event.playerId);

  const player = event.playerId ? getMatchIndex(context.match).playerById.get(event.playerId) : undefined;
  const agent = player ? agentInfoOf(player) : undefined;
  const ability =
    agent && event.ability
      ? ((event.ability.slot ? getAbility(agent, event.ability.slot) : undefined) ??
        agent.abilities.find((a) => a.name === event.ability?.name))
      : undefined;
  const icon = useIcon(mapImagesEnabled() ? (ability?.iconUrl ?? null) : null);
  const iconScale = icon ? (CAST_RADIUS * 2 - 2) / Math.min(icon.width, icon.height) : 1;
  const text = castLabel(context, event);

  useClockFrame((tMs) => {
    const age = tMs - event.tMs;
    group.current?.opacity(hovered ? 1 : eventOpacity(age));
    const node = ring.current;
    if (node) {
      const u = Math.min(1, Math.max(0, age / PULSE_MS));
      node.radius(CAST_RADIUS + 4 + 16 * u);
      node.opacity(age < PULSE_MS ? 0.9 * (1 - u) : 0);
    }
    group.current?.getLayer()?.batchDraw();
  });

  return (
    <ScreenAnchor x={at.x} y={at.y} listening={false}>
      <Group ref={group}>
        <Circle ref={ring} radius={CAST_RADIUS + 4} stroke={color} strokeWidth={2} />
        <Circle radius={CAST_RADIUS} fill={MARKER_OUTLINE} stroke={EVENT_COLORS.cast} strokeWidth={2} />
        {icon ? (
          <Circle
            radius={CAST_RADIUS - 2}
            fillPatternImage={icon as unknown as HTMLImageElement}
            fillPatternScale={{ x: iconScale, y: iconScale }}
            fillPatternOffset={{ x: icon.width / 2, y: icon.height / 2 }}
            fillPatternRepeat="no-repeat"
          />
        ) : (
          <Text
            text={SLOT_KEYS[event.ability?.slot ?? ""] ?? "*"}
            x={-CAST_RADIUS}
            y={-CAST_RADIUS}
            width={CAST_RADIUS * 2}
            height={CAST_RADIUS * 2}
            align="center"
            verticalAlign="middle"
            fontFamily={FONT}
            fontStyle="800"
            fontSize={11}
            fill={EVENT_COLORS.cast}
          />
        )}
        <Label visible={hovered} y={-CAST_RADIUS - 8}>
          <Tag
            fill="rgb(9 12 17 / 94%)"
            stroke="rgb(255 255 255 / 22%)"
            strokeWidth={1}
            cornerRadius={6}
            pointerDirection="down"
            pointerWidth={8}
            pointerHeight={6}
          />
          <Text text={text} fontFamily={FONT} fontStyle="600" fontSize={12} fill="#eef1f6" padding={5} />
        </Label>
      </Group>
    </ScreenAnchor>
  );
}

/**
 * Casts on the map. The one in reach of the pointer shows its label ("<Agent> <Ability> - cast from here"); the layer
 * itself takes no pointer events, so this follows the board's pointer tracker.
 */
export function CastMarkers({ context }: { context: MarkerContext }) {
  const events = useMapEvents(context.round, CAST_TYPES);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const { gameToStage } = useBoardGeometry();
  const eventsRef = useRef(events);
  useEffect(() => {
    eventsRef.current = events;
  });

  useEffect(() => {
    const update = () => {
      const pointer = pointerTracker.get();
      let best: number | null = null;
      if (pointer) {
        const view = useAppStore.getState().view;
        const time = playbackClock.getTime();
        let bestDistance = HOVER_RADIUS;
        for (const event of eventsRef.current) {
          if (eventOpacity(time - event.tMs) < 0.2 || !event.position) continue;
          const screen = localToScreen(view, gameToStage(event.position));
          const distance = Math.hypot(screen.x - pointer.screen.x, screen.y - pointer.screen.y);
          if (distance <= bestDistance) {
            bestDistance = distance;
            best = event.index;
          }
        }
      }
      setHoveredIndex((current) => (current === best ? current : best));
    };
    update();
    return pointerTracker.subscribe(update);
  }, [events, gameToStage]);

  return events.map((event) => (
    <CastMarker key={event.index} event={event} context={context} hovered={hoveredIndex === event.index} />
  ));
}
