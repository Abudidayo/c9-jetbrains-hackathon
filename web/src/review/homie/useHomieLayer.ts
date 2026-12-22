import { useCallback, useEffect, useRef, useState } from "react";
import type { GamePoint } from "../../map/types";
import type { HomieState } from "../littleHomie/art";
import type { Mark } from "./homieDrawings";

/** What little homie does out on the map. Null while it is at home in the dock. */
export type HomieOut = Extract<HomieState, "walking" | "drawing" | "writing"> | null;
/** One walk, in game coordinates. The first one starts from the dock, so it has no `from`. `count` is the marks it is for. */
export type HomieWalk = { from: GamePoint | null; to: GamePoint; started: number; count: number };
export type HomieDrawing = { marks: Mark[]; state: HomieOut; walk: HomieWalk | null };

const nothing: HomieDrawing = { marks: [], state: null, walk: null };
export const moveTime = 700;
export const drawTime = 500;

/** Nothing moves for a coach who asked for less motion, or while the browser tab is hidden and its timers are slowed. */
function still() {
  return document.hidden || Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
}

/** What little homie has drawn on the map. It is never part of the coach's drawings, their undo or what is saved. */
export function useHomieLayer() {
  const [layer, setLayer] = useState(nothing);
  // The run that is on: what takes it one step further, and what says the rest of its facts are shown. Null when none is.
  const run = useRef<{ advance: () => void; finish: () => void } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // A run that is stopped still says the rest of its facts, so its answer is never left half shown.
  const stop = useCallback(() => {
    clearTimeout(timer.current);
    const stopped = run.current;
    run.current = null;
    stopped?.finish();
  }, []);

  /**
   * Marks an answer's facts one after another. `onStep` says which fact can be shown now. It is called once for every
   * step, in order: as each is marked, or for all that are left when the run is cleared or replaced.
   */
  const play = useCallback((steps: Mark[][], { onStep }: { onStep: (step: number) => void }) => {
    stop();
    setLayer(nothing);
    let step = 0;
    let to: GamePoint | null = null;
    const marked = (count: number) => steps.slice(0, count).flat();

    // What `onStep` does can start another run or clear this one. This one then ends here.
    function done() {
      onStep(step++);
      if (run.current === mine) advance();
    }

    function advance() {
      if (step === steps.length) {
        run.current = null;
        setLayer({ ...nothing, marks: marked(step) });
        return;
      }
      const marks = steps[step];
      if (marks.length === 0 || still()) return done();
      const [first] = marks;
      // The end of the mark: an arrow's head, or a spot on the ring rather than its empty middle.
      const next = first.points.at(-1)!;
      const walk = { from: to, to: next, started: performance.now(), count: marks.length };
      to = next;
      setLayer({ marks: marked(step), state: "walking", walk });
      timer.current = setTimeout(() => {
        const state = marks.every(({ kind }) => kind === "Text") ? "writing" : "drawing";
        setLayer({ marks: marked(step + 1), state, walk });
        timer.current = setTimeout(done, drawTime);
      }, moveTime);
    }

    function finish() {
      while (step < steps.length) onStep(step++);
    }

    const mine = { advance, finish };
    run.current = mine;
    advance();
  }, [stop]);

  /** Draws one option's plan in place of what was there. */
  const show = useCallback((marks: Mark[]) => {
    stop();
    setLayer({ ...nothing, marks });
  }, [stop]);

  const clear = useCallback(() => show([]), [show]);

  useEffect(() => {
    // The rest of the answer is marked at once when the browser tab is hidden, never left half shown.
    const onHide = () => {
      if (!document.hidden) return;
      clearTimeout(timer.current);
      run.current?.advance();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      // The review is gone, so there is nobody to tell.
      clearTimeout(timer.current);
      run.current = null;
    };
  }, []);

  return { layer, state: layer.state, play, show, clear };
}
