import type { Ref } from "react";

// The prototype's pixel pencil, on a 10 by 10 grid: the tip at the bottom left, the shaft, and the end at the top
// right. Each pixel is [x, y, opacity].
const pixels: [number, number, number][] = [
  [8, 0, .65], [7, 1, .65], [8, 1, .65], [9, 1, .65], [6, 2, 1], [7, 2, .65], [8, 2, .65], [5, 3, 1], [6, 3, 1], [7, 3, 1],
  [4, 4, 1], [5, 4, 1], [6, 4, 1], [3, 5, 1], [4, 5, 1], [5, 5, 1], [2, 6, .45], [3, 6, 1], [4, 6, 1], [1, 7, .45],
  [2, 7, .45], [3, 7, .45], [1, 8, 1], [2, 8, .45],
];

function PixelPencil() {
  return (
    <svg viewBox="0 0 10 10" aria-hidden="true" shapeRendering="crispEdges">
      {pixels.map(([x, y, opacity]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill="currentColor" fillOpacity={opacity < 1 ? opacity : undefined} />
      ))}
    </svg>
  );
}

export const PENCIL_LABEL = "Highlight something to ask about";

/**
 * Little homie's pencil, between the camera and little homie as on the board: it starts highlighting an area of the
 * map or a block on the right to ask about. Pressed again, it stops. `off` steps it away while the camera is used or
 * the question box is open, out of sight and out of the keyboard's way.
 */
export function AskPencil({ on, off, toggle, ref }: { on: boolean; off: boolean; toggle: () => void; ref?: Ref<HTMLButtonElement> }) {
  return (
    // The board draws the pencil and the camera as the same 32px tool, so the pencil takes the camera's look.
    <button ref={ref} type="button" className={`snapshot-camera ask-pencil${on ? " is-on" : ""}${off ? " is-off" : ""}`} aria-pressed={on}
      aria-label={PENCIL_LABEL} data-snapshot-ui inert={off} onClick={toggle}>
      <PixelPencil />
      <span className="snapshot-tip popup-surface" aria-hidden="true">{on ? "Stop highlighting" : PENCIL_LABEL}</span>
    </button>
  );
}
