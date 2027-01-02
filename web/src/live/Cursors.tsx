import { useEffect, useRef, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { cursorAt, cursorScreen, cursorShown, stillFor, type CursorPlaces } from "./cursorPlaces";
import { useLiveTopic } from "./LiveContext";
import { colourOf } from "./bubbleParts";
import type { LiveRoom } from "./room";

/** How quickly a cursor glides to where it was last seen, in milliseconds to go most of the way. */
const GLIDE_MS = 70;
/** Where the name starts from the arrow's tip, in pixels, as `live.css` places it. */
const NAME_FROM = { x: 18, y: 14 };

const flag = (node: HTMLElement, name: string, on: boolean) => {
  if (on) node.dataset[name] = "";
  else delete node.dataset[name];
};

const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;

/**
 * This page's cursor, sent as the pointer moves, and the others' cursors: an arrow in their colour with their name,
 * gliding between updates. They are moved straight on the page each frame, outside React, so a moving cursor never
 * draws the review again. They never take the pointer.
 */
export function LiveCursors({ room, places }: { room: LiveRoom; places: CursorPlaces }) {
  useLiveTopic(room, "people");
  const layer = useRef<HTMLDivElement>(null);
  const latest = useRef(places);
  useEffect(() => { latest.current = places; });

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

  // Showing: each frame, every cursor glides towards where it was last seen, and fades when it stays still.
  useEffect(() => {
    const element = layer.current;
    if (!element) return;
    const drawn = new Map<string, { x: number; y: number }>();
    const names = new Map<string, { name: string; width: number; height: number }>();
    let frame = 0;
    let last = performance.now();
    const draw = (now: number) => {
      const step = Math.min(100, now - last);
      last = now;
      const glide = reducedMotion() ? 1 : 1 - Math.exp(-step / GLIDE_MS);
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
        const at = { x: from.x + (target.x - from.x) * glide, y: from.y + (target.y - from.y) * glide };
        drawn.set(person.id, at);
        node.style.transform = `translate(${at.x}px, ${at.y}px)`;
        delete node.dataset.hidden;
        // Over the tabs, the round player and other controls the name would cover them, so only the arrow shows.
        flag(node, "bare", person.cursor!.over === "page" || person.cursor!.over === "player");
        // At the window's right or bottom edge the name goes to the left of the arrow, or above it, to be read whole.
        let name = names.get(person.id);
        if (name?.name !== person.name) {
          const label = node.querySelector("span")!;
          name = { name: person.name, width: label.offsetWidth, height: label.offsetHeight };
          names.set(person.id, name);
        }
        flag(node, "left", at.x + NAME_FROM.x + name.width > window.innerWidth);
        flag(node, "up", at.y + NAME_FROM.y + name.height > window.innerHeight);
        if (now - person.cursorAt > stillFor) node.dataset.still = "";
        else delete node.dataset.still;
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [room]);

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
