import type Konva from "konva";
import { BOARD_LAYER_ATTR } from "./layerTypes";

// Access to the Konva stage for export (C9-17) and for anything else that must read the canvas. The stage registers
// itself on mount; nothing else writes here.

let current: Konva.Stage | null = null;

export function registerBoardStage(stage: Konva.Stage | null): void {
  current = stage;
}

/** The mounted Konva stage, or null when the board is not on screen. Read-only use: do not add layers to it. */
export function getStageForExport(): Konva.Stage | null {
  return current;
}

export interface ExportOptions {
  /** Output pixels per CSS pixel. Default 2. */
  pixelRatio?: number;
  mimeType?: "image/png" | "image/jpeg";
  /** JPEG quality, 0..1. */
  quality?: number;
  /** Layer ids (see `BoardLayerDefinition.id`) left out of the image, e.g. `["overlays"]`. */
  hideLayers?: readonly string[];
  /** Fill behind the map, for an opaque image. Default: transparent. */
  background?: string;
}

/**
 * The board as it looks right now (current pan, zoom and side) as a data URL, or null when the board is not mounted.
 * Map images are loaded with `crossOrigin="anonymous"` and the host sends permissive CORS, so the canvas is not
 * tainted; if a future image breaks that, `toDataURL` throws a `SecurityError` and so does this.
 */
export function exportViewAsDataUrl(options: ExportOptions = {}): string | null {
  const stage = current;
  if (!stage) return null;
  const { pixelRatio = 2, mimeType = "image/png", quality, hideLayers = [], background } = options;

  const hidden = stage
    .getLayers()
    .filter((layer) => hideLayers.includes(String(layer.getAttr(BOARD_LAYER_ATTR))) && layer.visible());
  hidden.forEach((layer) => layer.visible(false));
  try {
    if (background === undefined) return stage.toDataURL({ pixelRatio, mimeType, quality });
    const source = stage.toCanvas({ pixelRatio });
    const canvas = document.createElement("canvas");
    canvas.width = source.width;
    canvas.height = source.height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.fillStyle = background;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(source, 0, 0);
    return canvas.toDataURL(mimeType, quality);
  } finally {
    hidden.forEach((layer) => layer.visible(true));
  }
}
