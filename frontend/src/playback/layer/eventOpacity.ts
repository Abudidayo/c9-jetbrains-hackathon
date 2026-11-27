import { EVENT_WINDOW_MS } from "../engine/events";

/** Fade-out stretch at the end of the event window, in ms. */
const FADE_MS = 900;

/** Opacity of a short event from its age: full, then fading over the last {@link FADE_MS} of the window. */
export function eventOpacity(ageMs: number): number {
  if (ageMs < 0 || ageMs > EVENT_WINDOW_MS) return 0;
  return Math.min(1, (EVENT_WINDOW_MS - ageMs) / FADE_MS);
}
