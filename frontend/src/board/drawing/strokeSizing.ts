/**
 * How big things are on screen (the rule is written up in README.md, "Stroke width and zoom").
 *
 * `Drawing.width` is in STAGE pixels: the map frame is 1024 stage pixels wide, so a stroke is a fixed fraction of the
 * map and looks the same on every screen. On screen it is `width * zoom`, so a stroke grows and shrinks with the map,
 * but never gets thinner than {@link MIN_STROKE_PX}. Arrow heads are sized from the on-screen stroke and have a floor
 * too, so they stay readable zoomed out and keep their shape (proportion to the stroke) zoomed in.
 */
export const MIN_STROKE_PX = 1.5;
/** Width of the outline drawn around a stroke so it reads on any map, in screen pixels. */
export const HALO_PX = 1.5;
/** Smallest arrow head (length, in screen pixels). */
export const MIN_HEAD_PX = 11;
/** Arrow head length as a multiple of the on-screen stroke width. */
export const HEAD_STROKE_RATIO = 4;
/** A press this close (screen px) to where it started is a click, not a drag. */
export const DRAG_THRESHOLD_PX = 3;
/** Pointer slop around thin lines when picking, in screen pixels (each side). */
export const HIT_SLOP_PX = 7;

/** On-screen stroke width for a drawing of `width` stage pixels at `scale` (screen px per stage px). */
export function strokeScreenPx(width: number, scale: number): number {
  return Math.max(MIN_STROKE_PX, width * scale);
}

/** On-screen arrow head length and half width for a stroke of `strokePx` screen pixels. */
export function arrowHeadPx(strokePx: number): { length: number; halfWidth: number } {
  const length = Math.max(MIN_HEAD_PX, strokePx * HEAD_STROKE_RATIO);
  return { length, halfWidth: length * 0.42 };
}

function parseHex(color: string): [number, number, number] {
  const hex = color.replace("#", "");
  return [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
}

/** Relative luminance of a `#RRGGBB` colour, 0 (black) to 1 (white). */
export function luminance(color: string): number {
  const [r, g, b] = parseHex(color).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [
    number,
    number,
    number,
  ];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export const isLightColor = (color: string): boolean => luminance(color) > 0.4;

/** The outline colour that makes `color` stand out: light around dark ink, dark around light ink. */
export const haloColor = (color: string): string =>
  isLightColor(color) ? "rgba(8, 10, 14, 0.62)" : "rgba(255, 255, 255, 0.92)";

/** Readable text colour on a `color` background. */
export const textColorOn = (color: string): string => (isLightColor(color) ? "#10141b" : "#ffffff");
