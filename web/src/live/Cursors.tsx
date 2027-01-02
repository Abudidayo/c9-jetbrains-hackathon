import { useEffect, useRef, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { cursorAt, cursorScreen, cursorShown, stillFor, type CursorPlaces } from "./cursorPlaces";
import { useLiveTopic } from "./LiveContext";
import { colourOf } from "./bubbleParts";
import type { LiveRoom } from "./room";

/** How quickly a cursor glides to where it was last seen, in milliseconds to go most of the way. */
const GLIDE_MS = 70;
/** Where the name starts from the arrow's tip, in pixels, as `live.css` places it, and where it ends when at the left. */
const NAME_FROM = { x: 18, y: 14 };
const NAME_LEFT_TO = 2;
/** The least room between a name and the window's left edge. */
const EDGE = 4;

const flag = (node: HTMLElement, name: string, on: boolean) => {
  if (on) node.dataset[name] = "";
  else delete node.dataset[name];
};

const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;

/**
 * This page's cursor, sent as the pointer moves, and the others' cursors: an arrow in their colour with their name,
 * gliding between updates. They are moved straight on the page, outside React, so a moving cursor never draws the
 * review again. They never take the pointer.
 */
export function LiveCursors({ room, places }: { room: LiveRoom; places: CursorPlaces }) {
  useLiveTopic(room, "people");
  const layer = useRef<HTMLDivElement>(null);
  const latest = useRef(places);
  // Set by the showing below: draws the cursors again, and looks again for the parts of the page they are over.
  const redraw = useRef<() => void>(() => {});
  const watch = useRef<() => void>(() => {});
  useEffect(() => {
    latest.current = places;
    watch.current();
  });

  // Sending: the pointer's place at most once a frame; the connection sends at most 20 a second.
  useEffect(() => {
    let frame = 0;
    let pointer: { x: number; y: number; target: Element | null } | null = null;
    const send = () => {
      frame = 0;
      room.setCursor(pointer && document.visibilityState === "visible"
        ? cursorAt(pointer.x, pointer.y, pointer.target, latest.current) : null);
    };
    const move = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      pointer = { x: event.clientX, y: event.clientY, target: event.target instanceof Element ? event.target : null };
      frame ||= requestAnimationFrame(send);
    };
    const gone = () => {
      pointer = null;
      cancelAnimationFrame(frame);
      frame = 0;
      room.setCursor(null);
    };
    const leave = (event: PointerEvent) => { if (!event.relatedTarget) gone(); };
    const hidden = () => { if (document.visibilityState === "hidden") gone(); };
    document.addEventListener("pointermove", move, { passive: true });
    document.addEventListener("pointerout", leave);
    window.addEventListener("blur", gone);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerout", leave);
      window.removeEventListener("blur", gone);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [room]);

  // Showing: a cursor glides towards where it was last seen, a frame at a time, and fades when it stays still. Frames
  // are asked for only while something moves: a cursor or the people arrive, or what a cursor is over moves on this
  // page (a scroll, a resize, a zoom or turn of the map, a change in the panel, a transition ending). Still, nothing runs.
  useEffect(() => {
    const element = layer.current;
    if (!element) return;
    const drawn = new Map<string, { x: number; y: number }>();
    // Measured again in a window of another width, where a long name is cut shorter or longer.
    const names = new Map<string, { name: string; view: number; width: number; height: number }>();
    let frame = 0;
    let last = 0;
    let gliding = false;
    let stillTimer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (frame || !room.people.size) return;
      frame = requestAnimationFrame(draw);
    };
    const draw = (now: number) => {
      frame = 0;
      // The first frame after a rest moves as far as one frame does, not as far as the whole rest.
      const step = gliding ? Math.max(0, Math.min(100, now - last)) : 1000 / 60;
      last = now;
      const glide = reducedMotion() ? 1 : 1 - Math.exp(-step / GLIDE_MS);
      let moving = false;
      let nextStill = Infinity;
      // A frame's time can be a little before the timer that asked for it: the fade goes by the clock.
      const clock = performance.now();
      for (const child of element.children) {
        const node = child as HTMLElement;
        const person = room.people.get(node.dataset.person ?? "");
        const target = person && cursorShown(person, room.here) ? cursorScreen(person.cursor!, latest.current) : null;
        if (!person || !target) {
          node.dataset.hidden = "";
          drawn.delete(node.dataset.person ?? "");
          continue;
        }
        const from = drawn.get(person.id) ?? target;
        let at = { x: from.x + (target.x - from.x) * glide, y: from.y + (target.y - from.y) * glide };
        // Within half a pixel it is there.
        if (Math.abs(target.x - at.x) < .5 && Math.abs(target.y - at.y) < .5) at = target;
        else moving = true;
        drawn.set(person.id, at);
        node.style.transform = `translate(${at.x}px, ${at.y}px)`;
        delete node.dataset.hidden;
        // Over the tabs, the round player and other controls the name would cover them, so only the arrow shows.
        flag(node, "bare", person.cursor!.over === "page" || person.cursor!.over === "player");
        // At the window's right or bottom edge the name goes to the left of the arrow, or above it, to be read whole.
        let name = names.get(person.id);
        if (name?.name !== person.name || name.view !== window.innerWidth) {
          const label = node.querySelector("span")!;
          name = { name: person.name, view: window.innerWidth, width: label.offsetWidth, height: label.offsetHeight };
          names.set(person.id, name);
        }
        const left = at.x + NAME_FROM.x + name.width > window.innerWidth;
        flag(node, "left", left);
        // Too long for the room on the left as well, it starts at the window's left edge, so its start can be read.
        const shift = left ? Math.max(0, EDGE - (at.x + NAME_LEFT_TO - name.width)) : 0;
        const shifted = shift ? `${shift}px` : "";
        if (node.style.getPropertyValue("--name-shift") !== shifted) node.style.setProperty("--name-shift", shifted);
        flag(node, "shifted", shift > 0);
        flag(node, "up", at.y + NAME_FROM.y + name.height > window.innerHeight);
        const stillAt = person.cursorAt + stillFor;
        flag(node, "still", clock >= stillAt);
        if (clock < stillAt) nextStill = Math.min(nextStill, stillAt);
      }
      gliding = moving;
      if (moving) schedule();
      clearTimeout(stillTimer);
      stillTimer = nextStill === Infinity ? undefined : setTimeout(schedule, nextStill - clock);
    };
    redraw.current = schedule;
    schedule();
    const stopCursors = room.subscribe("cursor", schedule);
    const stopZoom = latest.current.zoom.subscribe(schedule);
    // The cursors' own fades are no move of what they are over.
    const moved = (event: Event) => {
      if (!(event.target instanceof Node) || !element.contains(event.target)) schedule();
    };
    const moves = ["scroll", "transitionend", "animationend"] as const;
    moves.forEach((name) => document.addEventListener(name, moved, { capture: true, passive: true }));
    window.addEventListener("resize", schedule);
    document.fonts?.addEventListener("loadingdone", schedule);
    // The map, its board and the side column change size, and the panel's blocks and rows change place. These parts
    // can come later than the cursors, or be drawn anew, so they are looked for again after each render of the page.
    // On a phone the page is one column: something above them that grows moves them, and only what holds them grows.
    const sized = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
    const changed = new MutationObserver(schedule);
    let watched: (HTMLElement | null)[] = [];
    watch.current = () => {
      const { map, stage, side } = latest.current;
      const parts = [map.current, stage.current, side.current];
      if (parts.every((part, index) => part === watched[index])) return;
      watched = parts;
      sized?.disconnect();
      changed.disconnect();
      for (const part of parts) if (part) sized?.observe(part);
      for (let holder = side.current?.parentElement; holder; holder = holder.parentElement) sized?.observe(holder);
      if (side.current) changed.observe(side.current, { subtree: true, childList: true, attributes: true, characterData: true });
      schedule();
    };
    watch.current();
    return () => {
      redraw.current = () => {};
      watch.current = () => {};
      cancelAnimationFrame(frame);
      clearTimeout(stillTimer);
      stopCursors();
      stopZoom();
      moves.forEach((name) => document.removeEventListener(name, moved, { capture: true }));
      window.removeEventListener("resize", schedule);
      document.fonts?.removeEventListener("loadingdone", schedule);
      sized?.disconnect();
      changed.disconnect();
    };
  }, [room]);
  // A turn of the map ("View from") puts the points of the map elsewhere on the screen.
  useEffect(() => redraw.current(), [places.projection]);

  return createPortal(
    <div ref={layer} className="live-cursors" aria-hidden="true">
      {[...room.people.values()].map((person) => (
        <div key={person.id} className="live-cursor" data-person={person.id} data-hidden=""
          style={{ "--person": colourOf(person) } as CSSProperties}>
          <svg viewBox="0 0 16 20" width="16" height="20">
            <path d="M1.5 1.5v15.2l4.1-3.9 2.7 5.7 2.6-1.2-2.7-5.6h5.6z" fill="var(--person)" stroke="#101114"
              strokeWidth="1.3" strokeLinejoin="round" />
          </svg>
          <span>{person.name}</span>
        </div>
      ))}
    </div>,
    document.body,
  );
}
