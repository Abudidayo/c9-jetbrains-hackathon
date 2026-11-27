import type { Callout } from "@/maps";
import type { Size } from "./viewMath";

/** Lower is more important: sites and mid first, spawns last. Decides which label wins when two would overlap. */
export function calloutPriority(callout: Pick<Callout, "region" | "superRegion">): number {
  const { region, superRegion } = callout;
  if (/spawn/i.test(region) || /spawn/i.test(superRegion)) return 3;
  if (/site/i.test(region)) return 0;
  if (/^(a|b|c|mid|market|garden)$/i.test(superRegion)) return 1;
  return 2;
}

export interface LabelBox {
  /** Position in the list the boxes were given in. */
  index: number;
  /** Rectangle on the screen, in CSS pixels. */
  x: number;
  y: number;
  width: number;
  height: number;
  priority: number;
}

const overlaps = (a: LabelBox, b: LabelBox, gap: number) =>
  a.x < b.x + b.width + gap &&
  b.x < a.x + a.width + gap &&
  a.y < b.y + b.height + gap &&
  b.y < a.y + a.height + gap;

/**
 * Which labels to show: the most important first, each only if it is on screen and does not touch one already chosen.
 * Zooming in frees space, so more names appear; zooming out thins them out instead of piling them up.
 */
export function pickVisibleLabels(boxes: readonly LabelBox[], viewport: Size, gap = 4): Set<number> {
  const chosen: LabelBox[] = [];
  const order = [...boxes].sort((a, b) => a.priority - b.priority || a.index - b.index);
  for (const box of order) {
    const onScreen =
      box.x + box.width > 0 && box.y + box.height > 0 && box.x < viewport.width && box.y < viewport.height;
    if (!onScreen || chosen.some((other) => overlaps(box, other, gap))) continue;
    chosen.push(box);
  }
  return new Set(chosen.map((box) => box.index));
}
