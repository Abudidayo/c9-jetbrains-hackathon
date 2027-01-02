import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type Ref, type RefObject } from "react";
import { keepsWorkInTab } from "../../api/client";

// The prototype's pixel camera, on a 10 by 10 grid: the body, the bump on top, the lens and the flash.
const body = [
  ...[1, 2, 3, 4, 5, 6, 7, 8].flatMap((x) => [[x, 3], [x, 8]]),
  ...[4, 5, 6, 7].flatMap((y) => [[1, y], [8, y]]),
  [3, 2], [4, 2],
  [4, 4], [5, 4], [3, 5], [6, 5], [3, 6], [6, 6], [4, 7], [5, 7],
];

function PixelCamera() {
  return (
    <svg viewBox="0 0 10 10" aria-hidden="true" shapeRendering="crispEdges">
      {body.map(([x, y]) => <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill="currentColor" />)}
      <rect x="7" y="4" width="1" height="1" fill="currentColor" fillOpacity=".55" />
    </svg>
  );
}

/**
 * Little homie's camera: takes a snapshot of part of the review for the evaluation. It sits beside the Ask button,
 * where the prototype puts it beside little homie's pencil. `off` steps it away while the pencil's question box is
 * open, as on the board: out of sight and out of the keyboard's way.
 */
export function SnapshotCamera({ on, off = false, toggle, ref }: {
  on: boolean; off?: boolean; toggle: () => void; ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button ref={ref} type="button" className={`snapshot-camera${on ? " is-on" : ""}${off ? " is-off" : ""}`} aria-pressed={on}
      aria-label="Take a snapshot" data-snapshot-ui inert={off} onClick={toggle}>
      <PixelCamera />
      <span className="snapshot-tip" aria-hidden="true">{on ? "Stop picking" : "Take a snapshot"}</span>
    </button>
  );
}

// How long the confirmation stays, unless the pointer or the keyboard is on it.
export const toastTime = 4200;
// The toast's live region is on the page this long before its words, so a screen reader hears them as a change.
export const sayAfter = 100;

function CheckIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true">
      <path d="M4.5 10.5l3.5 3.5 7.5-8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
        strokeLinejoin="round" />
    </svg>
  );
}

/**
 * Says the snapshot is saved, with a way to the evaluation. It sits in the tab row just before the Evaluation tab, so
 * it covers neither that tab nor the review. It goes after a while however often the review is drawn again meanwhile,
 * as it is while a round plays.
 */
export function SnapshotToast({ open, done, beside }: {
  open: () => void; done: () => void; beside: RefObject<HTMLElement | null>;
}) {
  const [held, setHeld] = useState(false);
  // The tab is on screen before the toast is, so where it goes is known when it first shows.
  const [place] = useState<CSSProperties>(() => {
    const tab = beside.current?.getBoundingClientRect();
    if (!tab?.width) return { right: 24, top: 12 };
    if (window.matchMedia?.("(max-width: 760px)").matches) return { right: 12, top: Math.max(12, tab.bottom + 6) };
    return { right: window.innerWidth - tab.left + 16, top: tab.top + tab.height / 2 - 22 };
  });
  const [said, setSaid] = useState(false);
  const latestDone = useRef(done);
  useLayoutEffect(() => {
    latestDone.current = done;
  });
  useEffect(() => {
    const timer = setTimeout(() => setSaid(true), sayAfter);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (held) return;
    const timer = setTimeout(() => latestDone.current(), toastTime);
    return () => clearTimeout(timer);
  }, [held]);
  return (
    <div className="snapshot-toast" style={place} onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
      <CheckIcon />
      <span role="status">{said ? (keepsWorkInTab() ? "Added to Evaluation" : "Saved to Evaluation") : ""}</span>
      <button type="button" onClick={open}>Open</button>
    </div>
  );
}
