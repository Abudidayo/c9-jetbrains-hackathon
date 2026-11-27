import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import type Konva from "konva";
import { Stage } from "react-konva";
import { useMapImage } from "@/maps";
import { useAppStore } from "@/store";
import { registeredTools, resolveTool, type ToolDefinition } from "@/shell/ToolRail/toolRegistry";
import { EmptyState } from "@/ui/EmptyState/EmptyState";
import { BoardGeometryContext, createGeometry } from "./boardView";
import { findBoardTarget } from "./boardPointer";
import { DebugReadout } from "./DebugReadout";
import { registerBoardStage } from "./exportStage";
import { registeredLayers } from "./layerRegistry";
import type { BoardLayerDefinition } from "./layerTypes";
import { createStageInteraction, type StageInteraction } from "./StageInteraction";
import { useBoardMap, viewRotation } from "./useBoardMap";
import { useDevicePixelRatio } from "./useDevicePixelRatio";
import { useStageKeyboard } from "./useStageKeyboard";
import { MapStatusNotice, ViewControls } from "./ViewControls";
import { WorldLayer } from "./WorldLayer";
import styles from "./BoardStage.module.css";

export interface BoardStageProps {
  /** Pixel size of the board area, kept up to date by the shell. */
  width: number;
  height: number;
  /** Layers to draw. Default: every `*.layer.tsx` under `src/`. For tests. */
  layers?: readonly BoardLayerDefinition[];
  /** Tools that can be active. Default: every `*.tool.tsx` under `src/`. For tests. */
  tools?: readonly ToolDefinition[];
}

/**
 * The map board: a Konva stage filling `width` x `height` with one Konva layer per registered layer (`*.layer.tsx`),
 * all carrying the same pan / zoom / rotation. It owns pointer input and forwards it to the active tool only. See
 * `README.md` in this folder for the seams.
 */
export function BoardStage({
  width,
  height,
  layers = registeredLayers,
  tools = registeredTools,
}: BoardStageProps) {
  const map = useBoardMap();
  const boardName = useAppStore((state) => state.board?.name ?? "Board");
  const orientation = useAppStore((state) => state.board?.orientation ?? "attack");
  const rotation = useAppStore((state) => state.view.rotation);
  const activeToolId = useAppStore((state) => state.activeToolId);
  const mapImage = useMapImage(map);

  const hostRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Konva.Stage>(null);
  const interactionRef = useRef<StageInteraction | null>(null);

  const geometry = useMemo(
    () =>
      map
        ? createGeometry(
            map,
            orientation === "attack" ? "attacker" : "defender",
            rotation,
            mapImage,
            () => useAppStore.getState().view.scale,
          )
        : null,
    [map, orientation, rotation, mapImage],
  );
  const geometryRef = useRef(geometry);
  const tool = resolveTool(activeToolId, tools);
  const toolRef = useRef(tool);
  useLayoutEffect(() => {
    geometryRef.current = geometry;
    toolRef.current = tool;
  });

  // Size, then map and side: the first fits the map to the stage, the second turns it to the chosen side.
  const { setViewport, resetView, setViewRotation } = useAppStore.getState();
  useLayoutEffect(() => setViewport({ width, height }), [width, height, setViewport]);
  const mapKey = map?.id;
  const wantedRotation = map ? viewRotation(map, orientation) : 0;
  const shownMapKey = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (shownMapKey.current !== mapKey) {
      shownMapKey.current = mapKey;
      resetView(wantedRotation);
    } else {
      setViewRotation(wantedRotation);
    }
  }, [mapKey, wantedRotation, resetView, setViewRotation]);

  // Pointer and wheel input on the stage's own element.
  const hasStage = geometry !== null;
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    registerBoardStage(stage);
    const interaction = createStageInteraction({
      element: stage.container(),
      getTool: () => toolRef.current,
      getGeometry: () => geometryRef.current,
      hitTest: (screen) => findBoardTarget(stage.getIntersection(screen)),
    });
    interactionRef.current = interaction;
    return () => {
      interaction.dispose();
      interactionRef.current = null;
      registerBoardStage(null);
    };
  }, [hasStage]);

  // A press in progress belongs to the tool that started it; switching tools ends it.
  const toolId = tool?.id;
  useEffect(() => {
    interactionRef.current?.refreshCursor();
    return () => interactionRef.current?.cancelGesture();
  }, [toolId]);

  useStageKeyboard(interactionRef, hostRef);

  useDevicePixelRatio(stageRef);

  if (!map || !geometry) {
    return (
      <div className={styles.stage}>
        <EmptyState title="Unknown map">
          This board points at a map this version does not know. Pick a map in the top bar.
        </EmptyState>
      </div>
    );
  }

  return (
    <div className={styles.stage}>
      <div
        ref={hostRef}
        className={styles.host}
        tabIndex={0}
        role="application"
        aria-label={`${boardName}, ${map.name} map board`}
        aria-description="Drag to pan, scroll to zoom. Plus and minus zoom, zero fits the map, arrow keys pan."
        data-testid="board-stage"
        data-rotation={rotation}
        data-side={orientation}
        data-map={map.name}
      >
        <BoardGeometryContext.Provider value={geometry}>
          <Stage ref={stageRef} width={width} height={height}>
            {layers.map((definition) => (
              <WorldLayer key={definition.id} definition={definition} />
            ))}
          </Stage>
        </BoardGeometryContext.Provider>
      </div>
      <MapStatusNotice status={mapImage.status} mapName={map.name} />
      <ViewControls />
      <DebugReadout map={map} />
    </div>
  );
}
