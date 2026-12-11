import { useEffect, useState, type CSSProperties, type Ref, type RefObject } from "react";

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
 * The camera: takes a snapshot of part of the review for the evaluation. It sits at the foot of the map for now, and
 * moves beside little homie's pencil once little homie is on screen (C9-46).
 */
export function SnapshotCamera({ on, toggle, ref }: { on: boolean; toggle: () => void; ref?: Ref<HTMLButtonElement> }) {
  return (
    <button ref={ref} type="button" className={`snapshot-camera${on ? " is-on" : ""}`} aria-pressed={on}
      aria-label="Take a snapshot" data-snapshot-ui onClick={toggle}>
      <PixelCamera />
      <span className="snapshot-tip" aria-hidden="true">{on ? "Stop picking" : "Take a snapshot"}</span>
    </button>
  );
}

// How long "Saved to Evaluations" stays, unless the pointer or the keyboard is on it.
const toastTime = 4200;

function CheckIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true">
      <path d="M4.5 10.5l3.5 3.5 7.5-8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
        strokeLinejoin="round" />
    </svg>
  );
}

/**
 * Says the snapshot is saved, with a way to the evaluation. It sits in the tab row just before the Evaluations tab, so
 * it covers neither that tab nor the review.
 */
export function SnapshotToast({ open, done, beside }: {
  open: () => void; done: () => void; beside: RefObject<HTMLElement | null>;
}) {
  const [held, setHeld] = useState(false);
  // The tab is on screen before the toast is, so where it goes is known when it first shows.
  const [place] = useState<CSSProperties>(() => {
    const tab = beside.current?.getBoundingClientRect();
    return tab?.width ? { right: window.innerWidth - tab.left + 16, top: tab.top + tab.height / 2 - 22 } : { right: 24, top: 12 };
  });
  useEffect(() => {
    if (held) return;
    const timer = setTimeout(done, toastTime);
    return () => clearTimeout(timer);
  }, [held, done]);
  return (
    <div className="snapshot-toast" role="status" style={place} onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
      <CheckIcon />
      <span>Saved to Evaluations</span>
      <button type="button" onClick={open}>Open</button>
    </div>
  );
}
