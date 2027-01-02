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

/** The rows of a panel outside the evaluation, counted in the same order on every page. */
const rows = "li, tr";

/** The first words of a row: its name, as a place, a player or a round. Letters in place of a picture are none. */
function firstWords(row: Element) {
  const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent?.trim();
    if (text && !node.parentElement?.closest("[aria-hidden='true']")) return text;
  }
  return "";
}

/**
 * Which list a panel shows, in a few letters: the first words of each of its rows, and whether they are the last
 * answer, still shown while the next one loads. A row is named with them, so a page showing another list, as while
 * new counts load, shows no cursor there rather than one on another row. Of a row inside another, as a player's
 * abilities, only its place counts: its words, as how many are left, change with the moment each page is at.
 */
function listOf(panel: HTMLElement) {
  let hash = 0x811c9dc5;
  for (const row of panel.querySelectorAll(rows)) {
    const inside = row.parentElement?.closest(rows);
    const words = inside && panel.contains(inside) ? "+" : `${row.closest("[data-stale]") ? "~" : ""}${firstWords(row)}|`;
    for (const letter of words) hash = Math.imul(hash ^ letter.codePointAt(0)!, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/**
 * The block or row of the panel under the pointer, and where in it. It is the same one on every page, however each
 * window lays it out: rows and blocks differ in height, so pixels down the panel would land on another one.
 */
function itemAt(x: number, y: number, target: Element | null, panel: HTMLElement): LiveCursor["item"] {
  const block = target?.closest<HTMLElement>(".evaluation-block[data-id]");
  const row = block ? null : target?.closest(rows);
  const element = block ?? row;
  if (!element || !panel.contains(element)) return null;
  const key = block ? `block:${block.dataset.id}` : `item:${[...panel.querySelectorAll(rows)].indexOf(row!)}:${listOf(panel)}`;
  const box = element.getBoundingClientRect();
  // The service takes a key of 100 characters at most.
  if (!box.width || !box.height || key.length > 100) return null;
  const part = (value: number) => Math.min(1, Math.max(0, value));
  return { key, x: part((x - box.left) / box.width), y: part((y - box.top) / box.height) };
}

/** The block or row an item names on this page, or null where this page doesn't have it. */
function elementOf(key: string, panel: HTMLElement) {
  if (key.startsWith("block:")) {
    return panel.querySelector(`.evaluation-block[data-id="${CSS.escape(key.slice("block:".length))}"]`);
  }
  // A page from before the list's letters sends the row's place in the list alone.
  const row = /^item:(\d+)(?::(\w+))?$/.exec(key);
  if (!row || (row[2] !== undefined && row[2] !== listOf(panel))) return null;
  return panel.querySelectorAll(rows)[Number(row[1])] ?? null;
}

const boardBox = (stage: HTMLElement | null) => stage?.querySelector(".map-board")?.getBoundingClientRect() ?? null;

/** What this page's pointer is over, as the others' pages can show it. Null where nothing is shown: over Ask and the top bar. */
export function cursorAt(x: number, y: number, target: Element | null, places: CursorPlaces): LiveCursor | null {
  if (document.body.classList.contains("is-highlighting") || target?.closest(`${askParts}, ${topBar}`)) return null;
  // Only over the board itself: the zoom and drawing tools beside it are controls, which the name would cover.
  if (places.stage.current?.contains(target) && places.projection) {
    const board = boardBox(places.stage.current);
    const point = board && gamePointAt({ x, y }, board, places.zoom.get(), places.projection);
    if (point) return { over: "map", x: point.x, y: point.y };
  }
  const panel = panelOf(places.side.current);
  if (panel?.contains(target)) {
    const box = panel.getBoundingClientRect();
    // The pixels down the panel are for a page from before `item`.
    if (box.width) {
      const item = itemAt(x, y, target, panel);
      return { over: "panel", x: (x - box.left) / box.width, y: y - box.top + scrollerOf(panel).scrollTop, ...item && { item } };
    }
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
    const element = cursor.item && elementOf(cursor.item.key, panel);
    // A block or row this page doesn't have, as one just removed here, or shows in another list: no cursor, as the pixels
    // down the panel would land on another one.
    if (cursor.item && !element) return null;
    const over = element?.getBoundingClientRect();
    const point = cursor.item && over
      ? { x: over.left + cursor.item.x * over.width, y: over.top + cursor.item.y * over.height }
      : { x: box.left + cursor.x * box.width, y: box.top + cursor.y - scrollerOf(panel).scrollTop };
    return point.y < box.top || point.y > box.bottom ? null : point;
  }
  if (cursor.over === "player") {
    const box = document.querySelector(".round-player")?.getBoundingClientRect();
    return box?.width ? { x: box.left + cursor.x * box.width, y: box.top + cursor.y * box.height } : null;
  }
  return { x: cursor.x * window.innerWidth, y: cursor.y * window.innerHeight };
}
