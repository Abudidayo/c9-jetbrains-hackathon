import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type Ref } from "react";
import type { HomieState } from "../littleHomie/art";
import { LittleHomie } from "../littleHomie/LittleHomie";
import { askPanelId } from "./AskPanel";

const margin = 8;
const clamp = (value: number) => Math.max(0, Math.min(1, value));
type Point = { x: number; y: number };

// Store fractions of the available travel so both controls stay reachable after resizing the map.
function dockStyle({ x, y }: Point) {
  const offset = (fraction: number) => `calc(${fraction * 100}% + ${margin * (1 - 2 * fraction)}px)`;
  return {
    inset: `${offset(y)} auto auto ${offset(x)}`,
    transform: `translate(${-100 * x}%, ${-100 * y}%)`,
  };
}

export function AskDock({ ref, children, open, toggle, state = "idle" }: {
  ref: Ref<HTMLButtonElement>; children: ReactNode; open: boolean; toggle: () => void;
  /** What little homie is doing. Drawing and writing are not for the dock: they hang from the place it marks. */
  state?: Exclude<HomieState, "drawing" | "writing">;
}) {
  const dock = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<Point>();
  const drag = useRef<{ id: number; start: Point; move: (dx: number, dy: number) => void } | null>(null);
  const dragged = useRef(false);

  function movement() {
    const box = dock.current!.getBoundingClientRect();
    const map = dock.current!.parentElement!.getBoundingClientRect();
    return (dx: number, dy: number) => setPosition({
      x: clamp((box.left - map.left - margin + dx) / Math.max(1, map.width - box.width - margin * 2)),
      y: clamp((box.top - map.top - margin + dy) / Math.max(1, map.height - box.height - margin * 2)),
    });
  }

  function start(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || drag.current) return;
    dragged.current = false;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { id: event.pointerId, start: { x: event.clientX, y: event.clientY }, move: movement() };
  }

  function follow(event: PointerEvent<HTMLButtonElement>) {
    const active = drag.current;
    if (!active || active.id !== event.pointerId) return;
    const dx = event.clientX - active.start.x;
    const dy = event.clientY - active.start.y;
    if (!dragged.current && Math.hypot(dx, dy) < 5) return;
    dragged.current = true;
    active.move(dx, dy);
  }

  function end(event: PointerEvent<HTMLButtonElement>) {
    if (drag.current?.id === event.pointerId) drag.current = null;
  }

  function nudge(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    const dx = Number(event.key === "ArrowRight") - Number(event.key === "ArrowLeft");
    const dy = Number(event.key === "ArrowDown") - Number(event.key === "ArrowUp");
    if (event.key === "Home") setPosition(undefined);
    else if (dx || dy) movement()(dx * 16, dy * 16);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  return (
    <div ref={dock} className="ask-dock" style={position && dockStyle(position)}
      data-left={position && position.x < 0.5 || undefined}>
      {children}
      <button ref={ref} type="button" className="ask-opener" aria-label="Ask little homie"
        title="Click to ask. Drag or use arrow keys to move. Home resets the position."
        aria-controls={askPanelId} aria-expanded={open} onKeyDown={nudge}
        onPointerDown={start} onPointerMove={follow} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
        onClick={event => { if (!dragged.current || event.detail === 0) toggle(); }}>
        <LittleHomie state={state} />
      </button>
    </div>
  );
}
