/** The fields of a WheelEvent the classifier looks at. */
export interface WheelInput {
  deltaX: number;
  deltaY: number;
  /** 0 pixels, 1 lines, 2 pages. */
  deltaMode: number;
  ctrlKey: boolean;
  shiftKey: boolean;
}

export type WheelAction =
  | { kind: "zoom"; factor: number; trackpad: boolean }
  | { kind: "pan"; dx: number; dy: number; trackpad: boolean };

const LINE_PX = 16;
const PAGE_PX = 400;
/** Events within this long of a clearly-trackpad event are trackpad events too (momentum scrolling). */
export const TRACKPAD_STICKY_MS = 250;

const toPixels = (delta: number, mode: number) =>
  mode === 1 ? delta * LINE_PX : mode === 2 ? delta * PAGE_PX : delta;

/**
 * What a wheel event means on the board:
 *  - ctrl + wheel is a trackpad pinch (browsers synthesise it) or ctrl + mouse wheel: zoom, finely;
 *  - a mouse wheel notch zooms around the cursor;
 *  - a trackpad two-finger scroll pans.
 * The two devices are told apart by what the event reveals: horizontal movement, fractional or line-based deltas
 * only a trackpad produces, and a short "stickiness" so a scroll that started as a trackpad one stays one. A trackpad
 * scrolling only vertically in whole pixels can look like a mouse and zooms; dragging pans in every case.
 */
export function classifyWheel(input: WheelInput, now: number, lastTrackpadAt: number): WheelAction {
  const dx = toPixels(input.deltaX, input.deltaMode);
  const dy = toPixels(input.deltaY, input.deltaMode);

  if (input.ctrlKey) {
    return { kind: "zoom", factor: Math.min(1.25, Math.max(0.8, Math.exp(-dy * 0.01))), trackpad: false };
  }

  const pixelMode = input.deltaMode === 0;
  const trackpad =
    pixelMode &&
    (input.deltaX !== 0 || !Number.isInteger(input.deltaY) || now - lastTrackpadAt < TRACKPAD_STICKY_MS);
  if (trackpad) return { kind: "pan", dx: -dx, dy: -dy, trackpad: true };

  // Shift + mouse wheel scrolls sideways, as it does everywhere else.
  if (input.shiftKey) return { kind: "pan", dx: -dy, dy: 0, trackpad: false };

  // One notch (about 100 px, or 3 lines) is a bit over 15 %.
  return { kind: "zoom", factor: Math.min(1.5, Math.max(1 / 1.5, Math.exp(-dy * 0.0015))), trackpad: false };
}
