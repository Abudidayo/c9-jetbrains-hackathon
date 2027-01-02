import { useEffect, useEffectEvent, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type Ref } from "react";
import { animations, type HomieState } from "../littleHomie/art";
import { LittleHomie } from "../littleHomie/LittleHomie";
import { useAsleep } from "../littleHomie/useAsleep";
import { askPanelId } from "./AskPanel";
import { bubble, clearOf, margin } from "./clearOf";

const landingTime = animations.landing.body.steps.reduce((total, [, ms]) => total + ms, 0);
const clamp = (value: number) => Math.max(0, Math.min(1, value));
type Point = { x: number; y: number };
// The map's controls, by their tag. What stands on the map itself (a player, a use of utility) is drawn inside its SVG,
// and the open Appearance menu lies over little homie (ask.css).
const controlTags = "button, a, input, select";
const isControl = (element: Element) => !element.closest("svg, .ask-dock, .review-pop");

// Store fractions of the available travel so both controls stay reachable after resizing the map.
function dockStyle(place: Point | undefined, aside: Point | undefined) {
  const offset = (fraction: number, before: number) => `calc(${fraction * 100}% + ${before * (1 - fraction) - margin * fraction}px)`;
  return {
    ...place && {
      inset: `${offset(place.y, margin + bubble)} auto auto ${offset(place.x, margin)}`,
      transform: `translate(${-100 * place.x}%, ${-100 * place.y}%)`,
    },
    ...aside && { translate: `${aside.x}px ${aside.y}px` },
  };
}
// Steps shorter than this are the browser rounding, not a control in the way.
const still = (step: Point) => Math.hypot(step.x, step.y) < .5;

export function AskDock({ ref, children, open, toggle, state = "idle" }: {
  ref: Ref<HTMLButtonElement>; children: ReactNode; open: boolean; toggle: () => void;
  /**
   * What little homie is doing for the coach. While it is "idle", the dock shows its own states: asleep, hover.
   * Drawing and writing are not for the dock: they hang from the place it marks.
   */
  state?: Exclude<HomieState, "drawing" | "writing">;
}) {
  const dock = useRef<HTMLDivElement>(null);
  // Where the coach put it (none: its resting place), and how far it stands aside from there while a control is in the way.
  const [position, setPosition] = useState<Point>();
  const [aside, setAside] = useState<Point>();
  const drag = useRef<{ id: number; start: Point; move: ReturnType<typeof movement> } | null>(null);
  const dragged = useRef(false);

  const [carried, setCarried] = useState<"held" | "landing">();
  const [hovered, setHovered] = useState(false);
  const asleep = useAsleep(dock, state === "idle" && !carried);
  const doing = carried ?? (state !== "idle" ? state : asleep ? "sleeping" : hovered ? "hover" : "idle");
  // It listens towards what the coach points at: Ask on its right, or else the middle of the map.
  const listensLeft = doing === "listening" && !open && (position?.x ?? 1) >= 0.5;

  useEffect(() => {
    if (carried !== "landing") return;
    const timer = window.setTimeout(() => setCarried(undefined), landingTime);
    return () => window.clearTimeout(timer);
  }, [carried]);

  // The place for a move of the dock from where it is now, kept off the map's controls.
  function movement() {
    const parent = dock.current!.parentElement!;
    const box = dock.current!.getBoundingClientRect();
    const frame = parent.getBoundingClientRect();
    const map = { left: frame.left, right: frame.right, top: frame.top + bubble, bottom: frame.bottom };
    const controls = [...parent.querySelectorAll(controlTags)].filter(isControl)
      .map((control) => control.getBoundingClientRect()).filter(({ width }) => width > 0);
    return (dx: number, dy: number) => {
      const at = {
        x: Math.max(map.left + margin, Math.min(map.right - margin - box.width, box.left + dx)),
        y: Math.max(map.top + margin, Math.min(map.bottom - margin - box.height, box.top + dy)),
      };
      const { x, y } = clearOf(at, box, controls, map);
      return {
        step: { x: x - box.left, y: y - box.top },
        to: {
          x: clamp((x - map.left - margin) / Math.max(1, map.right - map.left - box.width - margin * 2)),
          y: clamp((y - map.top - margin) / Math.max(1, map.bottom - map.top - box.height - margin * 2)),
        },
      };
    };
  }

  // The map can change size under it, or show a new control where the coach put it ("Try again"). It stands aside
  // while that control is there, and goes back once it has gone.
  const keepClear = useEffectEvent(() => {
    // A last change of size can still be told while the dock is being taken away.
    if (drag.current || !dock.current) return;
    // A hidden map has no places to measure.
    const { width, height } = dock.current.getBoundingClientRect();
    if (!width || !height) return;
    // zero-ok: a pixel offset, and not standing aside is 0px from where the coach put it.
    const back = { x: -(aside?.x ?? 0), y: -(aside?.y ?? 0) };
    const { step } = movement()(back.x, back.y);
    const next = { x: step.x - back.x, y: step.y - back.y };
    setAside(now => still(next) ? undefined : now && Math.hypot(now.x - next.x, now.y - next.y) < .5 ? now : next);
  });
  useEffect(() => {
    const map = dock.current!.parentElement!;
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => keepClear());
    resized?.observe(map);
    const changed = new MutationObserver((changes) => {
      if (changes.some(({ type, addedNodes, removedNodes }) => type === "attributes"
        || [...addedNodes, ...removedNodes].some((node) => node instanceof HTMLElement))) keepClear();
    });
    changed.observe(map, { childList: true, subtree: true });
    // Its own moves too: Home puts it back at its resting place, and a control can appear while it is carried.
    changed.observe(dock.current!, { attributes: true, attributeFilter: ["style", "data-held"] });
    return () => {
      resized?.disconnect();
      changed.disconnect();
    };
  }, []);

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
    setCarried("held");
    setPosition(active.move(dx, dy).to);
    setAside(undefined);
  }

  function end(event: PointerEvent<HTMLButtonElement>) {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = null;
    if (dragged.current) setCarried("landing");
  }

  function nudge(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    const dx = Number(event.key === "ArrowRight") - Number(event.key === "ArrowLeft");
    const dy = Number(event.key === "ArrowDown") - Number(event.key === "ArrowUp");
    if (event.key === "Home") setPosition(undefined);
    else if (dx || dy) setPosition(movement()(dx * 16, dy * 16).to);
    else return;
    setAside(undefined);
    event.preventDefault();
    event.stopPropagation();
  }

  return (
    <div ref={dock} className="ask-dock" style={dockStyle(position, aside)}
      data-left={position && position.x < 0.5 || undefined} data-held={carried === "held" || undefined}
      onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}>
      {children}
      <button ref={ref} type="button" className="ask-opener" aria-label="Ask little homie"
        title="Click to ask. Drag or use arrow keys to move. Home resets the position."
        aria-controls={askPanelId} aria-expanded={open} onKeyDown={nudge}
        onPointerDown={start} onPointerMove={follow} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
        onClick={event => { if (!dragged.current || event.detail === 0) toggle(); }}>
        <LittleHomie state={doing} side={listensLeft ? "left" : undefined} />
      </button>
    </div>
  );
}
