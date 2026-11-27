import { beforeEach, describe, expect, it } from "vitest";
import { fitScale, mapExtent, screenToLocal } from "@/board/stage/viewMath";
import { useAppStore } from "./index";

const VIEWPORT = { width: 900, height: 600 };
const view = () => useAppStore.getState().view;

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
});

describe("viewSlice", () => {
  it("starts fitted and does nothing until the stage is measured", () => {
    expect(view().fitted).toBe(true);
    useAppStore.getState().zoomBy(2);
    useAppStore.getState().panBy(10, 10);
    expect(view().scale).toBe(1);
  });

  it("fits and centres the map on the first measurement", () => {
    useAppStore.getState().setViewport(VIEWPORT);
    expect(view().scale).toBeCloseTo(fitScale(VIEWPORT), 10);
    expect(view().offset).toEqual({ x: 450, y: 300 });
    expect(view().fitted).toBe(true);
    expect(view().viewport).toEqual(VIEWPORT);
  });

  it("refits on resize while untouched, keeps the centre once the user moved the map", () => {
    const { setViewport, zoomBy } = useAppStore.getState();
    setViewport(VIEWPORT);
    setViewport({ width: 1200, height: 800 });
    expect(view().offset).toEqual({ x: 600, y: 400 });
    expect(view().scale).toBeCloseTo(fitScale({ width: 1200, height: 800 }), 10);

    zoomBy(2, { x: 700, y: 450 });
    const local = screenToLocal(view(), { x: 600, y: 400 });
    setViewport({ width: 1000, height: 700 });
    expect(view().fitted).toBe(false);
    const after = screenToLocal(view(), { x: 500, y: 350 });
    expect(after.x).toBeCloseTo(local.x, 6);
    expect(after.y).toBeCloseTo(local.y, 6);
  });

  it("zooms around the cursor, stops at the limits and clears 'fitted'", () => {
    const { setViewport, zoomBy } = useAppStore.getState();
    setViewport(VIEWPORT);
    const anchor = { x: 700, y: 200 };
    const before = screenToLocal(view(), anchor);
    zoomBy(1.5, anchor);
    expect(view().fitted).toBe(false);
    const after = screenToLocal(view(), anchor);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);

    zoomBy(1e6);
    const max = view().scale;
    zoomBy(2);
    expect(view().scale).toBe(max);
    zoomBy(1e-9);
    expect(view().scale).toBeCloseTo(view().fitScale * 0.5, 10);
  });

  it("never loses the map off screen", () => {
    const { setViewport, panBy } = useAppStore.getState();
    setViewport(VIEWPORT);
    panBy(1e7, 1e7);
    expect(view().offset.x - mapExtent(view()) / 2).toBeLessThan(VIEWPORT.width);
    expect(view().offset.y - mapExtent(view()) / 2).toBeLessThan(VIEWPORT.height);
  });

  it("reset view fits again; with a rotation it also turns the map", () => {
    const { setViewport, zoomBy, resetView } = useAppStore.getState();
    setViewport(VIEWPORT);
    zoomBy(3);
    resetView();
    expect(view().fitted).toBe(true);
    expect(view().scale).toBeCloseTo(view().fitScale, 10);
    resetView(270);
    expect(view().rotation).toBe(270);
  });

  it("rotating keeps what is at the centre of the viewport there", () => {
    const { setViewport, zoomBy, panBy, setViewRotation } = useAppStore.getState();
    setViewport(VIEWPORT);
    zoomBy(2.5);
    panBy(-60, 40);
    const centre = { x: 450, y: 300 };
    const before = screenToLocal(view(), centre);
    setViewRotation(180);
    const after = screenToLocal(view(), centre);
    expect(view().rotation).toBe(180);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
  });

  it("transformView pans and zooms in one update (pinch)", () => {
    const { setViewport, transformView } = useAppStore.getState();
    setViewport(VIEWPORT);
    const start = view();
    transformView({ dx: 30, dy: -10, factor: 1.4, anchor: { x: 500, y: 320 } });
    expect(view().scale).toBeCloseTo(start.scale * 1.4, 10);
    expect(view().fitted).toBe(false);
  });

  it("toggles the callout overlay and the debug readout", () => {
    const { setShowCallouts, toggleDebug } = useAppStore.getState();
    expect(useAppStore.getState().showCallouts).toBe(true);
    setShowCallouts(false);
    expect(useAppStore.getState().showCallouts).toBe(false);
    const debug = useAppStore.getState().showDebug;
    toggleDebug();
    expect(useAppStore.getState().showDebug).toBe(!debug);
  });
});
