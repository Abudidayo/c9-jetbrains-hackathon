import type { Page } from "@playwright/test";

/**
 * Waits until the map stops gliding after a zoom or a turn: until it shows the same part in eight frames in a row. In
 * frames, not in time, as a busy computer can take longer over one frame of the glide than a short wait.
 */
export const settled = (page: Page) => page.evaluate(() => new Promise<void>((done) => {
  let last: string | null | undefined;
  let same = 0;
  const frame = () => {
    const now = document.querySelector(".review-map .map-board")?.getAttribute("viewBox");
    same = now && now === last ? same + 1 : 0;
    last = now;
    if (same >= 8) done();
    else requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}));
