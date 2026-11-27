import { useLayoutEffect, useMemo, useRef } from "react";
import type Konva from "konva";
import { Circle, Group, Label, Tag, Text } from "react-konva";
import { calloutDisplayName } from "@/maps";
import { useAppStore } from "@/store";
import type { ViewState } from "@/store/viewSlice";
import { useBoardGeometry } from "../boardView";
import { calloutPriority, pickVisibleLabels, type LabelBox } from "../calloutLabels";
import { LAYER_ORDER, type BoardLayerDefinition } from "../layerTypes";
import { ScreenAnchor } from "../ScreenAnchor";
import { localToScreen } from "../viewMath";

/** Gap between the callout's point and the bottom of its label, in screen pixels. */
const LIFT = 7;
const FONT =
  'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

interface Measured {
  width: number;
  height: number;
}

function CalloutLabels() {
  const geometry = useBoardGeometry();
  const { map, mapImage } = geometry;
  const rootRef = useRef<Konva.Group>(null);
  const showDots = mapImage.status === "loaded";

  const items = useMemo(
    () =>
      map.callouts.map((callout) => ({
        name: calloutDisplayName(callout),
        point: geometry.gameToStage(callout),
        priority: calloutPriority(callout),
      })),
    [map, geometry],
  );

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const groups = root.getChildren() as Konva.Group[];

    // Centre each label above its point and measure it once; its size in screen pixels never changes.
    const sizes: Measured[] = groups.map((group) => {
      const label = group.findOne<Konva.Label>("Label");
      if (!label) return { width: 0, height: 0 };
      const width = label.width();
      const height = label.height();
      label.offset({ x: width / 2, y: height + LIFT });
      return { width, height };
    });

    const apply = (view: ViewState) => {
      if (view.viewport.width <= 0) return;
      const boxes: LabelBox[] = items.map((item, index) => {
        const size = sizes[index] ?? { width: 0, height: 0 };
        const centre = localToScreen(view, item.point);
        return {
          index,
          x: centre.x - size.width / 2,
          y: centre.y - size.height - LIFT,
          width: size.width,
          height: size.height,
          priority: item.priority,
        };
      });
      const visible = pickVisibleLabels(boxes, view.viewport);
      let changed = false;
      groups.forEach((group, index) => {
        const show = visible.has(index);
        if (group.visible() !== show) {
          group.visible(show);
          changed = true;
        }
      });
      if (changed) root.getLayer()?.batchDraw();
    };

    apply(useAppStore.getState().view);
    return useAppStore.subscribe((state, previous) => {
      if (state.view !== previous.view) apply(state.view);
    });
  }, [items]);

  return (
    <Group ref={rootRef} listening={false}>
      {items.map((item) => (
        <ScreenAnchor
          key={`${item.name}:${item.point.x}:${item.point.y}`}
          x={item.point.x}
          y={item.point.y}
          listening={false}
        >
          {showDots ? <Circle radius={3} fill="#f4f6fa" stroke="#0b0e13" strokeWidth={1.5} /> : null}
          <Label>
            <Tag fill="rgb(9 12 17 / 82%)" stroke="rgb(255 255 255 / 16%)" strokeWidth={1} cornerRadius={6} />
            <Text
              text={item.name}
              fontFamily={FONT}
              fontSize={12}
              fontStyle="600"
              fill="#eef1f6"
              padding={4}
              lineHeight={1.1}
            />
          </Label>
        </ScreenAnchor>
      ))}
    </Group>
  );
}

function CalloutsLayer() {
  const show = useAppStore((state) => state.showCallouts);
  const { mapImage } = useBoardGeometry();
  if (!show || mapImage.status === "loading") return null;
  return <CalloutLabels />;
}

const calloutsLayer: BoardLayerDefinition = {
  id: "callouts",
  order: LAYER_ORDER.callouts,
  Component: CalloutsLayer,
  listening: false,
};

export default calloutsLayer;
