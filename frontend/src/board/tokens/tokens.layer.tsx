import { useEffect, useMemo, useRef } from "react";
import type Konva from "konva";
import { Group } from "react-konva";
import type { Token } from "@/contract/board-doc";
import { boardItem } from "@/board/stage/boardPointer";
import { stagePixelsPerGameUnit, useBoardGeometry } from "@/board/stage/boardView";
import { LAYER_ORDER, type BoardLayerDefinition } from "@/board/stage/layerTypes";
import { ScreenAnchor } from "@/board/stage/ScreenAnchor";
import { useVisibleBoardItems } from "@/notes/visibility";
import { useAppStore } from "@/store";
import { RotateHandle } from "./RotateHandle";
import { installRotateGesture } from "./rotateGesture";
import { TokenArea } from "./TokenAreas";
import { TokenBody } from "./TokenBody";
import { hasDirection } from "./tokenGeometry";

/**
 * Every token of the board at its game position. Two passes keep the order right: all ability areas first (under every
 * icon, never hit-tested), then the icons, each marked with `boardItem(id)` so the selection tool can pick it.
 */
function TokensLayer() {
  const geometry = useBoardGeometry();
  const items = useVisibleBoardItems(); // pinned items outside their moment are neither drawn nor hittable
  const selectedIds = useAppStore((state) => state.selectedItemIds);
  const rootRef = useRef<Konva.Group>(null);

  const tokens = useMemo(() => items.filter((item): item is Token => item.kind === "token"), [items]);
  const perGame = stagePixelsPerGameUnit(geometry.map);
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);
  const rotatable =
    selectedIds.length === 1 ? tokens.find((t) => t.id === selectedIds[0] && hasDirection(t)) : undefined;

  // The rotate handle is a drag the stage would hand to the active tool; take it first (see rotateGesture.ts).
  useEffect(() => {
    const container = rootRef.current?.getStage()?.container();
    return container ? installRotateGesture(container) : undefined;
  }, []);

  return (
    <Group ref={rootRef}>
      <Group listening={false}>
        {tokens.map((token) => (
          <TokenArea key={token.id} token={token} plane={geometry} stagePerGameUnit={perGame} />
        ))}
      </Group>
      {tokens.map((token) => {
        const { x, y } = geometry.gameToStage({ x: token.x, y: token.y });
        return (
          <ScreenAnchor key={token.id} x={x} y={y} {...boardItem(token.id)}>
            <TokenBody token={token} selected={selected.has(token.id)} />
          </ScreenAnchor>
        );
      })}
      {rotatable ? (
        <ScreenAnchor
          key={`handle-${rotatable.id}`}
          {...geometry.gameToStage({ x: rotatable.x, y: rotatable.y })}
          listening={false}
        >
          <RotateHandle token={rotatable} plane={geometry} viewRotation={geometry.rotation} />
        </ScreenAnchor>
      ) : null}
    </Group>
  );
}

const tokensLayer: BoardLayerDefinition = { id: "tokens", order: LAYER_ORDER.tokens, Component: TokensLayer };
export default tokensLayer;
