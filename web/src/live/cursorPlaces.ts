import type { RefObject } from "react";
import type { MapProjection } from "../map/projection";
import type { ZoomStore } from "../map/zoom";
import type { LiveCursor } from "./messages";
import type { Here, Person } from "./room";
import { gamePointAt, screenPointOf, spotPlace } from "./spot";

/** A cursor that has not moved for this long fades. */
export const stillFor = 10_000;
/** Where little homie is on the page: nothing over it is sent, as Ask is private. */
export const askParts = ".ask-panel, .ask-dock, .ask-composer, .ask-picked";
/** The top bar, where each has their own people, Share and account: a cursor there would only cover the others'. */
const topBar = ".app-header";

export interface CursorPlaces {
  /** The live map's section and its stage, where the board is. */
  map: RefObject<HTMLElement | null>;
  stage: RefObject<HTMLElement | null>;
  /** The right-hand column: the view's own panel, or the evaluation. */
  side: RefObject<HTMLElement | null>;
  zoom: ZoomStore;
  projection: MapProjection | null;
}

const panelOf = (side: HTMLElement | null) =>
  side?.querySelector<HTMLElement>(".review-evaluation-side:not([hidden])") ?? side?.querySelector<HTMLElement>(".review-view-panel:not([hidden])") ?? null;

/** The part of a panel that scrolls, whose scrolling moves what the cursor points at. */
function scrollerOf(panel: HTMLElement) {
  if (panel.scrollHeight > panel.clientHeight + 1) return panel;
  for (const element of panel.querySelectorAll<HTMLElement>("*")) {
    if (element.scrollHeight > element.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(element).overflowY)) return element;
  }
  return panel;
}

const boardBox = (stage: HTMLElement | null) => stage?.querySelector(".map-board")?.getBoundingClientRect() ?? null;

/** What this page's pointer is over, as the others' pages can show it. Null where nothing is shown: over Ask and the top bar. */
export function cursorAt(x: number, y: number, target: Element | null, places: CursorPlaces): LiveCursor | null {
  if (document.body.classList.contains("is-highlighting") || target?.closest(`${askParts}, ${topBar}`)) return null;
  const map = places.map.current;
  if (map?.contains(target) && places.projection) {
    const board = boardBox(places.stage.current);
    const point = board && gamePointAt({ x, y }, board, places.zoom.get(), places.projection);
    if (point) return { over: "map", x: point.x, y: point.y };
  }
  const panel = panelOf(places.side.current);
  if (panel?.contains(target)) {
    const box = panel.getBoundingClientRect();
    if (box.width) return { over: "panel", x: (x - box.left) / box.width, y: y - box.top + scrollerOf(panel).scrollTop };
  }
  const player = target?.closest<HTMLElement>(".round-player");
  if (player) {
    const box = player.getBoundingClientRect();
    if (box.width && box.height) return { over: "player", x: (x - box.left) / box.width, y: (y - box.top) / box.height };
  }
  if (!window.innerWidth || !window.innerHeight) return null;
  return { over: "page", x: x / window.innerWidth, y: y / window.innerHeight };
}

/** Whether someone's cursor shows on this page: only to people at the same place, and over the panel to those who see it. */
export function cursorShown(person: Person, here: Here | null) {
  const { cursor, spot } = person;
  if (!cursor || !spot || !here || spotPlace(spot) !== here.place) return false;
  if (cursor.over === "panel") return !here.askOpen && (spot.evaluation === "closed") === (here.evaluation === "closed");
  return true;
}

/** Where someone's cursor is on this page's screen, or null where this page has nothing under it. */
export function cursorScreen(cursor: LiveCursor, places: CursorPlaces) {
  if (cursor.over === "map") {
    const board = boardBox(places.stage.current);
    const area = places.map.current?.getBoundingClientRect();
    if (!board || !area || !places.projection) return null;
    const point = screenPointOf(cursor, board, places.zoom.get(), places.projection);
    if (!point || point.x < area.left || point.x > area.right || point.y < area.top || point.y > area.bottom) return null;
    return point;
  }
  if (cursor.over === "panel") {
    const panel = panelOf(places.side.current);
    const box = panel?.getBoundingClientRect();
    if (!panel || !box?.width) return null;
    const y = box.top + cursor.y - scrollerOf(panel).scrollTop;
    return y < box.top || y > box.bottom ? null : { x: box.left + cursor.x * box.width, y };
  }
  if (cursor.over === "player") {
    const box = document.querySelector(".round-player")?.getBoundingClientRect();
    return box?.width ? { x: box.left + cursor.x * box.width, y: box.top + cursor.y * box.height } : null;
  }
  return { x: cursor.x * window.innerWidth, y: cursor.y * window.innerHeight };
}
