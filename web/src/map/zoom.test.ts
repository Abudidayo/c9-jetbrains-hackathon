import { describe, expect, it } from "vitest";
import { MAP_SIZE } from "./projection";
import {
  boardPoint, createZoomStore, isZoomed, keepInRange, markScale, MAX_ZOOM, moveBy, onMapPart, shownBox, turnView, viewBoxOf,
  WHOLE_MAP, zoomAt,
} from "./zoom";

const wide = { width: 1000, height: 600 };
const square = { width: 800, height: 800 };

describe("zoomAt", () => {
  it("keeps the map under the pointer where it is", () => {
    const at = { x: 560, y: 250 };
    const before = boardPoint(WHOLE_MAP, wide, at);
    const view = zoomAt(WHOLE_MAP, wide, 2.5, at);
    expect(view.zoom).toBeCloseTo(2.5);
    const after = boardPoint(view, wide, at);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
  });

  it("keeps the point still step by step, as a wheel zooms", () => {
    const at = { x: 380, y: 420 };
    const before = boardPoint(WHOLE_MAP, square, at);
    let view = WHOLE_MAP;
    for (let step = 0; step < 12; step += 1) view = zoomAt(view, square, 1.1, at);
    const after = boardPoint(view, square, at);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
  });

  it("zooms towards the middle without a point", () => {
    const view = zoomAt(WHOLE_MAP, square, 2);
    expect(view).toEqual({ zoom: 2, x: MAP_SIZE / 2, y: MAP_SIZE / 2 });
  });

  it("stays from 1 to 6 times", () => {
    expect(zoomAt(WHOLE_MAP, square, 100).zoom).toBe(MAX_ZOOM);
    expect(zoomAt({ zoom: 3, x: 300, y: 300 }, square, 0.01)).toEqual(WHOLE_MAP);
  });

  it("goes back to the whole map, in the middle, at zoom 1", () => {
    const view = zoomAt({ zoom: 2, x: 300, y: 700 }, wide, 1 / 2, { x: 10, y: 10 });
    expect(view).toEqual(WHOLE_MAP);
    expect(isZoomed(view)).toBe(false);
  });
});

describe("keepInRange", () => {
  it("keeps the box's edges on the map", () => {
    const view = keepInRange({ zoom: 4, x: -500, y: MAP_SIZE + 500 }, square);
    const box = shownBox(view, square);
    expect(box.x).toBeCloseTo(0);
    expect(box.y + box.height).toBeCloseTo(MAP_SIZE);
  });

  it("keeps the map in the middle along a side that shows more than all of it", () => {
    // 1000 by 600 at zoom 1.2: 1.39 maps across, 0.83 of one down.
    const view = keepInRange({ zoom: 1.2, x: 100, y: 100 }, wide);
    expect(view.x).toBe(MAP_SIZE / 2);
    const box = shownBox(view, wide);
    expect(box.y).toBeCloseTo(0);
  });

  it("shows the view's own square in a box with no size, as a hidden picture has", () => {
    const box = shownBox(WHOLE_MAP, { width: 0, height: 0 });
    expect(box).toEqual(viewBoxOf(WHOLE_MAP));
    expect(onMapPart(shownBox(WHOLE_MAP, { width: 0, height: 300 }))).toEqual({ x: 0, y: 0, width: MAP_SIZE, height: MAP_SIZE });
  });

  it("never moves the map out of sight however far it is dragged", () => {
    let view = zoomAt(WHOLE_MAP, square, 3);
    view = moveBy(view, square, 50_000, -50_000);
    const box = shownBox(view, square);
    expect(box.x).toBeCloseTo(0);
    expect(box.y + box.height).toBeCloseTo(MAP_SIZE);
  });
});

describe("moveBy", () => {
  it("moves the map with the pointer", () => {
    const view = zoomAt(WHOLE_MAP, square, 4);
    const before = boardPoint(view, square, { x: 400, y: 400 });
    const moved = moveBy(view, square, 40, -20);
    const after = boardPoint(moved, square, { x: 440, y: 380 });
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it("does nothing at zoom 1", () => {
    expect(moveBy(WHOLE_MAP, wide, 300, 300)).toEqual(WHOLE_MAP);
  });
});

describe("viewBoxOf", () => {
  it("is the whole map at zoom 1", () => {
    expect(viewBoxOf(WHOLE_MAP)).toEqual({ x: 0, y: 0, width: MAP_SIZE, height: MAP_SIZE });
  });

  it("is a square a zoom's part of the map round the centre", () => {
    expect(viewBoxOf({ zoom: 4, x: 300, y: 500 })).toEqual({ x: 172, y: 372, width: 256, height: 256 });
  });
});

describe("turnView", () => {
  it("keeps the same spot when the board turns half round", () => {
    const view = turnView({ zoom: 3, x: 200, y: 300 }, 180);
    expect(view.x).toBeCloseTo(MAP_SIZE - 200);
    expect(view.y).toBeCloseTo(MAP_SIZE - 300);
    expect(view.zoom).toBe(3);
  });

  it("turns a quarter clockwise", () => {
    const view = turnView({ zoom: 2, x: MAP_SIZE / 2 + 100, y: MAP_SIZE / 2 }, 90);
    expect(view.x).toBeCloseTo(MAP_SIZE / 2);
    expect(view.y).toBeCloseTo(MAP_SIZE / 2 + 100);
  });
});

describe("markScale", () => {
  it("grows a mark on screen by the square root of the zoom", () => {
    for (const zoom of [1, 2.5, 4, 6]) expect(markScale(zoom) * zoom).toBeCloseTo(Math.sqrt(zoom));
  });
});

describe("onMapPart", () => {
  it("cuts a box to the map", () => {
    expect(onMapPart({ x: -100, y: 200, width: 400, height: 2000 })).toEqual({ x: 0, y: 200, width: 300, height: MAP_SIZE - 200 });
  });
});

describe("createZoomStore", () => {
  it("tells its listeners of a change, and only of a change", () => {
    const store = createZoomStore();
    let heard = 0;
    const stop = store.subscribe(() => { heard += 1; });
    store.set({ zoom: 2, x: 400, y: 400 });
    store.set({ zoom: 2, x: 400, y: 400 });
    expect(heard).toBe(1);
    stop();
    store.set(WHOLE_MAP);
    expect(heard).toBe(1);
    expect(store.get()).toBe(WHOLE_MAP);
  });
});
