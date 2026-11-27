import { useEffect, useMemo, useState } from "react";
import { Circle, Group, Label, Tag, Text } from "react-konva";
import { stagePixelsPerGameUnit, useBoardGeometry } from "@/board/stage/boardView";
import { pointerTracker } from "@/board/stage/pointerTracker";
import { ScreenAnchor } from "@/board/stage/ScreenAnchor";
import { localToScreen } from "@/board/stage/viewMath";
import { MARKER_OUTLINE } from "@/playback/layer/sideColors";
import { useAppStore } from "@/store";
import { highlightFor, NO_HIGHLIGHT, type HighlightRing } from "./highlightModel";
import { useFeedbackUi } from "./panelStore";
import { getFeedbackReport } from "./useFeedbackReport";

const FONT =
  'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

/** The colour of the highlight: the UI's focus blue, which is none of the side or event colours of the playback layer. */
export const HIGHLIGHT_COLOR = "#8cc4ff";
/** Ring radius in screen pixels: clear of the 11 px cast marker and its pulse start. */
const RING_RADIUS = 19;
/** The pointer counts as on a ring within this many screen pixels of its centre. */
const HOVER_RADIUS = 20;

function useHoveredRing(rings: readonly HighlightRing[]): string | null {
  const { gameToStage } = useBoardGeometry();
  const [hovered, setHovered] = useState<string | null>(null);
  useEffect(() => {
    const update = () => {
      const pointer = pointerTracker.get();
      let best: string | null = null;
      if (pointer) {
        const view = useAppStore.getState().view;
        let bestDistance = HOVER_RADIUS;
        for (const ring of rings) {
          const screen = localToScreen(view, gameToStage(ring.point));
          const distance = Math.hypot(screen.x - pointer.screen.x, screen.y - pointer.screen.y);
          if (distance <= bestDistance) {
            bestDistance = distance;
            best = ring.key;
          }
        }
      }
      setHovered((current) => (current === best ? current : best));
    };
    update();
    return pointerTracker.subscribe(update);
  }, [rings, gameToStage]);
  return hovered;
}

function Ring({ ring, numbered, hovered }: { ring: HighlightRing; numbered: boolean; hovered: boolean }) {
  const { gameToStage } = useBoardGeometry();
  const at = gameToStage(ring.point);
  return (
    <ScreenAnchor x={at.x} y={at.y} listening={false}>
      <Circle radius={RING_RADIUS} stroke={MARKER_OUTLINE} strokeWidth={5.5} />
      <Circle radius={RING_RADIUS} stroke={HIGHLIGHT_COLOR} strokeWidth={2.5} />
      {numbered ? (
        <Group x={RING_RADIUS * 0.72} y={-RING_RADIUS * 0.72}>
          <Circle radius={8} fill={HIGHLIGHT_COLOR} stroke={MARKER_OUTLINE} strokeWidth={1.5} />
          <Text
            text={String(ring.order)}
            x={-8}
            y={-8}
            width={16}
            height={16}
            align="center"
            verticalAlign="middle"
            fontFamily={FONT}
            fontStyle="800"
            fontSize={10}
            fill={MARKER_OUTLINE}
          />
        </Group>
      ) : null}
      <Label visible={hovered} y={-RING_RADIUS - 8}>
        <Tag
          fill="rgb(9 12 17 / 94%)"
          stroke="rgb(255 255 255 / 22%)"
          strokeWidth={1}
          cornerRadius={6}
          pointerDirection="down"
          pointerWidth={8}
          pointerHeight={6}
        />
        <Text
          text={ring.tooltip}
          fontFamily={FONT}
          fontStyle="600"
          fontSize={12}
          fill="#eef1f6"
          padding={5}
        />
      </Label>
    </ScreenAnchor>
  );
}

/**
 * Shows the selected observation on the map: a ring at each event of the round on screen that the observation refers
 * to, and for a cast-area observation a faint circle of the grouping radius around the group. Nothing is drawn with
 * no card selected, and a round the observation does not include shows no rings. Sizes are in screen pixels.
 */
export function FeedbackHighlight() {
  const match = useAppStore((s) => s.match);
  const roundIndex = useAppStore((s) => s.roundIndex);
  const selectedId = useFeedbackUi((s) => s.selectedId);
  const { gameToStage, map } = useBoardGeometry();

  const model = useMemo(() => {
    if (!match || selectedId === null) return NO_HIGHLIGHT;
    const observation = getFeedbackReport(match).observations.find((o) => o.id === selectedId) ?? null;
    return highlightFor(match, observation, roundIndex);
  }, [match, roundIndex, selectedId]);

  const hovered = useHoveredRing(model.rings);
  if (model.rings.length === 0 && !model.area) return null;

  const area = model.area;
  const areaCentre = area ? gameToStage(area.center) : null;
  return (
    <Group listening={false}>
      {area && areaCentre ? (
        <Circle
          x={areaCentre.x}
          y={areaCentre.y}
          radius={area.radius * stagePixelsPerGameUnit(map)}
          fill="rgb(140 196 255 / 9%)"
          stroke="rgb(140 196 255 / 70%)"
          strokeWidth={1.5}
          strokeScaleEnabled={false}
          dash={[6, 4]}
          listening={false}
        />
      ) : null}
      {model.rings.map((ring) => (
        <Ring key={ring.key} ring={ring} numbered={model.rings.length > 1} hovered={hovered === ring.key} />
      ))}
    </Group>
  );
}
