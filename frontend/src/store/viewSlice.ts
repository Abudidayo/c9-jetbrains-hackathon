import type { StateCreator } from "zustand";
import type { Rotation } from "@/maps";
import {
  fitScale,
  fitView,
  panView,
  rotateView,
  zoomLimits,
  zoomView,
  type Point,
  type Size,
  type ViewTransform,
} from "@/board/stage/viewMath";
import type { AppState } from "./index";

/** The board's view of the map: one transform from stage-local pixels to screen pixels (see `viewMath.ts`). */
export interface ViewState extends ViewTransform {
  /** The scale at which the whole map fits the viewport; "100 %" in the zoom readout. */
  fitScale: number;
  /** True while the map is still fitted and centred, so a resize refits it. Any pan or zoom clears it. */
  fitted: boolean;
  /** Size of the board stage in CSS pixels; (0, 0) until the stage is measured. */
  viewport: Size;
}

export interface ViewSlice {
  view: ViewState;
  /** The callout name overlay. */
  showCallouts: boolean;
  /** The cursor / nearest callout readout. On by default in dev builds; the backtick key toggles it. */
  showDebug: boolean;
  setViewport: (size: Size) => void;
  /** Fit and centre the map; optionally also set the rotation (map or side change). */
  resetView: (rotation?: Rotation) => void;
  /** Rotate the view, keeping what is at the viewport centre there. */
  setViewRotation: (rotation: Rotation) => void;
  /** Zoom by a factor around a screen point (default: the viewport centre). */
  zoomBy: (factor: number, anchor?: Point) => void;
  panBy: (dx: number, dy: number) => void;
  /** Pan and then zoom around `anchor` in one update (pinch). */
  transformView: (change: { dx: number; dy: number; factor: number; anchor: Point }) => void;
  setShowCallouts: (show: boolean) => void;
  toggleDebug: () => void;
}

const INITIAL_VIEWPORT: Size = { width: 0, height: 0 };

const initialView: ViewState = {
  scale: 1,
  offset: { x: 0, y: 0 },
  rotation: 0,
  fitScale: 1,
  fitted: true,
  viewport: INITIAL_VIEWPORT,
};

const sameTransform = (a: ViewTransform, b: ViewTransform) =>
  a.scale === b.scale && a.rotation === b.rotation && a.offset.x === b.offset.x && a.offset.y === b.offset.y;

const centreOf = (viewport: Size): Point => ({ x: viewport.width / 2, y: viewport.height / 2 });

export const createViewSlice: StateCreator<AppState, [], [], ViewSlice> = (set) => {
  const update = (change: (view: ViewState) => ViewState) =>
    set((state) => {
      const view = change(state.view);
      return view === state.view ? state : { view };
    });

  const fitted = (viewport: Size, rotation: Rotation): ViewState => ({
    ...fitView(viewport, rotation),
    fitScale: fitScale(viewport),
    fitted: true,
    viewport,
  });

  return {
    view: initialView,
    showCallouts: true,
    showDebug: import.meta.env.DEV,

    setViewport: (size) =>
      update((view) => {
        const viewport = { width: size.width, height: size.height };
        if (viewport.width === view.viewport.width && viewport.height === view.viewport.height) return view;
        if (viewport.width <= 0 || viewport.height <= 0) return { ...view, viewport };
        // First measurement, or the map was never moved: fit it again. Otherwise keep what is at the centre there.
        if (view.fitted || view.viewport.width <= 0) return fitted(viewport, view.rotation);
        const before = centreOf(view.viewport);
        const after = centreOf(viewport);
        const moved = panView(view, after.x - before.x, after.y - before.y, viewport);
        return { ...moved, fitScale: fitScale(viewport), viewport, fitted: false };
      }),

    resetView: (rotation) =>
      update((view) => {
        const next = rotation ?? view.rotation;
        if (view.viewport.width <= 0) return { ...view, rotation: next };
        return fitted(view.viewport, next);
      }),

    setViewRotation: (rotation) =>
      update((view) => {
        if (rotation === view.rotation) return view;
        if (view.viewport.width <= 0) return { ...view, rotation };
        if (view.fitted) return fitted(view.viewport, rotation);
        return { ...view, ...rotateView(view, rotation, centreOf(view.viewport), view.viewport) };
      }),

    zoomBy: (factor, anchor) =>
      update((view) => {
        if (view.viewport.width <= 0) return view;
        const next = zoomView(
          view,
          factor,
          anchor ?? centreOf(view.viewport),
          zoomLimits(view.fitScale),
          view.viewport,
        );
        if (sameTransform(next, view)) return view;
        return { ...view, ...next, fitted: false };
      }),

    panBy: (dx, dy) =>
      update((view) => {
        if (view.viewport.width <= 0 || (dx === 0 && dy === 0)) return view;
        const next = panView(view, dx, dy, view.viewport);
        if (sameTransform(next, view)) return view;
        return { ...view, ...next, fitted: false };
      }),

    transformView: ({ dx, dy, factor, anchor }) =>
      update((view) => {
        if (view.viewport.width <= 0) return view;
        const panned = panView(view, dx, dy, view.viewport);
        const next = zoomView(panned, factor, anchor, zoomLimits(view.fitScale), view.viewport);
        if (sameTransform(next, view)) return view;
        return { ...view, ...next, fitted: false };
      }),

    setShowCallouts: (showCallouts) => set({ showCallouts }),
    toggleDebug: () => set((state) => ({ showDebug: !state.showDebug })),
  };
};
