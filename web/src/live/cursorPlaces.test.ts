import { afterEach, expect, it } from "vitest";
import type { MapProjection } from "../map/projection";
import { createZoomStore, type ZoomStore } from "../map/zoom";
import { cursorAt, cursorScreen, type CursorPlaces } from "./cursorPlaces";

type Box = { left: number; top: number; width: number; height: number };

function boxed(element: Element, { left, top, width, height }: Box) {
  element.getBoundingClientRect = () => ({
    left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}),
  });
}

/**
 * A window with a panel beside the map: a list of rows, or the evaluation's blocks, each as tall as given. A wider
 * or narrower window wraps the words otherwise, so the same row or block is taller or shorter.
 */
function page(kind: "rows" | "blocks", panel: Box, heights: number[], names?: string[], stale = false):
  CursorPlaces & { parts: HTMLElement[] } {
  document.body.innerHTML = "";
  const side = document.body.appendChild(document.createElement("div"));
  const inner = side.appendChild(document.createElement("div"));
  inner.className = kind === "rows" ? "review-view-panel" : "review-evaluation-side";
  boxed(inner, panel);
  const list = inner.appendChild(document.createElement(kind === "rows" ? "ul" : "div"));
  if (stale) list.dataset.stale = "true";
  let top = panel.top + 40;
  const parts = heights.map((height, index) => {
    const part = list.appendChild(document.createElement(kind === "rows" ? "li" : "div"));
    if (kind === "blocks") {
      part.className = "evaluation-block";
      part.dataset.id = `block-${index}`;
    }
    part.appendChild(document.createElement("span")).textContent = names?.[index] ?? `Part ${index}`;
    boxed(part, { left: panel.left, top, width: panel.width, height });
    top += height + 6;
    return part;
  });
  const none = { current: null };
  return { map: none, stage: none, side: { current: side }, zoom: {} as ZoomStore, projection: null, parts };
}

const middleOf = (element: HTMLElement) => {
  const box = element.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
};

afterEach(() => { document.body.innerHTML = ""; });

it.each(["rows", "blocks"] as const)("lands on the same %s in a window laid out otherwise", (kind) => {
  // A wide window: each short. Pointing at the fourth.
  const wide = page(kind, { left: 1020, top: 60, width: 420, height: 800 }, [60, 32, 32, 32, 32]);
  const target = wide.parts[3].firstElementChild!;
  const at = middleOf(wide.parts[3]);
  const cursor = cursorAt(at.x, at.y, target, wide)!;
  expect(cursor).toMatchObject({ over: "panel", item: { x: .5, y: .5 } });

  // A narrow window: the first is taller, so the pixels down the panel are over the third there.
  const narrow = page(kind, { left: 700, top: 60, width: 320, height: 540 }, [110, 32, 32, 32, 32]);
  const point = cursorScreen(cursor, narrow)!;
  expect(point).toEqual(middleOf(narrow.parts[3]));
});

it("goes by the pixels down the panel for a page from before rows and blocks were sent", () => {
  const places = page("rows", { left: 700, top: 60, width: 320, height: 540 }, [110, 32]);
  expect(cursorScreen({ over: "panel", x: .5, y: 100 }, places)).toEqual({ x: 860, y: 160 });
});

it("shows no cursor over a row this page has scrolled out of sight", () => {
  const wide = page("rows", { left: 1020, top: 60, width: 420, height: 800 }, [32, 32, 32]);
  const cursor = cursorAt(1100, middleOf(wide.parts[2]).y, wide.parts[2], wide)!;
  const short = page("rows", { left: 700, top: 60, width: 320, height: 100 }, [32, 32, 32]);
  expect(cursorScreen(cursor, short)).toBeNull();
});

it("shows no cursor over a block this page no longer has, not over the one below it", () => {
  const theirs = page("blocks", { left: 1020, top: 60, width: 420, height: 800 }, [32, 32, 32]);
  const cursor = cursorAt(1100, middleOf(theirs.parts[1]).y, theirs.parts[1], theirs)!;
  const mine = page("blocks", { left: 1020, top: 60, width: 420, height: 800 }, [32, 32, 32]);
  mine.parts[1].remove();
  expect(cursorScreen(cursor, mine)).toBeNull();
});

it("shows no cursor where the other page shows another list, as while the new counts load", () => {
  const places = ["A Lobby", "A Main", "A Site", "B Main"];
  const theirs = page("rows", { left: 1020, top: 60, width: 420, height: 800 }, [32, 32, 32, 32], places);
  const cursor = cursorAt(1100, middleOf(theirs.parts[0]).y, theirs.parts[0].firstElementChild, theirs)!;
  // The same list: on the same row.
  const same = page("rows", { left: 700, top: 60, width: 320, height: 540 }, [32, 32, 32, 32], places);
  expect(cursorScreen(cursor, same)?.y).toBe(middleOf(same.parts[0]).y);
  // The last counts, in another order: A Site is first there.
  const old = page("rows", { left: 700, top: 60, width: 320, height: 540 }, [32, 32, 32, 32], ["A Site", "A Lobby", "B Main", "A Main"]);
  expect(cursorScreen(cursor, old)).toBeNull();
  // The same places, but still the last counts while the new ones load.
  const loading = page("rows", { left: 700, top: 60, width: 320, height: 540 }, [32, 32, 32, 32], places, true);
  expect(cursorScreen(cursor, loading)).toBeNull();
  // A shorter list, without that row.
  const shorter = page("rows", { left: 700, top: 60, width: 320, height: 540 }, [32], ["A Site"]);
  expect(cursorScreen({ ...cursor, item: { ...cursor.item!, key: "item:3" } }, shorter)).toBeNull();
});

it("lands on the same player when the two pages are at different moments of the round", () => {
  const box = { left: 1020, top: 60, width: 420, height: 800 };
  // Each player's row holds their abilities, whose words change with the moment, and letters where a picture didn't load.
  const players = (left: string[], letters = "") => {
    const places = page("rows", box, [48, 48, 48], ["Tamsin", "Quill", "Marlo"]);
    for (const row of places.parts) {
      if (letters) {
        const portrait = document.createElement("span");
        portrait.setAttribute("aria-hidden", "true");
        portrait.textContent = letters;
        row.prepend(portrait);
      }
      const abilities = row.appendChild(document.createElement("ul"));
      for (const words of left) abilities.appendChild(document.createElement("li")).textContent = words;
    }
    return places;
  };
  const theirs = players(["2", "1", "0/6"]);
  const cursor = cursorAt(1100, middleOf(theirs.parts[1]).y, theirs.parts[1].firstElementChild, theirs)!;
  const later = players(["0", "1", "Ready"], "Ja");
  expect(cursorScreen(cursor, later)?.y).toBe(middleOf(later.parts[1]).y);
  // With another number of abilities, its place in the list is another row's.
  expect(cursorScreen(cursor, players(["0", "1"]))).toBeNull();
});

it("sends the map's point only over the board, and the zoom and drawing tools beside it as controls", () => {
  document.body.innerHTML = "";
  const map = document.body.appendChild(document.createElement("section"));
  const stage = map.appendChild(document.createElement("div"));
  const board = stage.appendChild(document.createElement("div"));
  board.className = "map-board";
  boxed(board, { left: 0, top: 60, width: 900, height: 900 });
  const zoomIn = map.appendChild(document.createElement("button"));
  const arrow = map.appendChild(document.createElement("button"));
  const projection = { rotation: 0, project: (point: { x: number; y: number }) => point, unproject: (point: { x: number; y: number }) => point };
  const places: CursorPlaces = {
    map: { current: map }, stage: { current: stage }, side: { current: null }, zoom: createZoomStore(),
    projection: projection as unknown as MapProjection,
  };
  expect(cursorAt(450, 500, board, places)).toMatchObject({ over: "map" });
  // Zoom in sits over the board's top right corner, and the drawing tools over its left edge.
  expect(cursorAt(880, 80, zoomIn, places)).toMatchObject({ over: "page" });
  expect(cursorAt(20, 400, arrow, places)).toMatchObject({ over: "page" });
});
