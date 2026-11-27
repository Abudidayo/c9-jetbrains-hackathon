import type { ComponentType } from "react";

/** The Konva attribute the stage sets on each layer to the definition's `id`. */
export const BOARD_LAYER_ATTR = "boardLayerId";

/**
 * Where each kind of layer draws, bottom to top. A layer picks its slot from here so two tickets never fight over a
 * number; leave gaps (the slots are hundreds apart) for anything that has to sit between two of them.
 */
export const LAYER_ORDER = {
  /** The map image or the schematic (C9-11). */
  map: 100,
  /** Callout names (C9-11). */
  callouts: 200,
  /** Playback: player dots and tracks (C9-18). */
  playback: 300,
  /** Agent and ability tokens (C9-15). */
  tokens: 400,
  /** Arrows, lines, freehand, shapes (C9-16). */
  drawings: 500,
  /** Pinned notes (C9-20). */
  notes: 600,
  /** Selection handles, previews, guides: always on top. */
  overlays: 900,
} as const;

/**
 * What a `*.layer.tsx` file default-exports. The stage renders `Component` inside its own Konva `Layer`, in `order`,
 * carrying the pan, zoom and rotation, so the component places nodes at stage-local positions
 * (`useBoardGeometry().gameToStage(point)`) and does nothing about the view.
 */
export interface BoardLayerDefinition {
  /** Stable, unique. Also set on the Konva layer (attr `boardLayerId`), which `exportViewAsDataUrl({ hideLayers })` matches. */
  id: string;
  /** Lower draws first (below). Use a slot from {@link LAYER_ORDER}. Ties are broken by id. */
  order: number;
  /** A component that renders Konva nodes (`<Group>`, `<Circle>`, ...). It gets no props: it uses the hooks. */
  Component: ComponentType;
  /**
   * Whether the layer takes part in hit testing (default true). Turn it off for a layer with nothing to pick, such
   * as the map: it saves a hit canvas.
   */
  listening?: boolean;
}
