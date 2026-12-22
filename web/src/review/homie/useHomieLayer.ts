import { useCallback, useEffect, useRef, useState } from "react";
import type { GamePoint } from "../../map/types";
import type { Mark } from "./HomieMarks";

/** One move of the cursor, in game coordinates. The first one starts from the map's edge, so it has no `from`. */
export type CursorMove = { from: GamePoint | null; to: GamePoint; started: number; leaving: boolean };
export type HomieDrawing = { marks: Mark[]; state: "walking" | "drawing" | null; cursor: CursorMove | null };

const nothing: HomieDrawing = { marks: [], state: null, cursor: null };
export const moveTime = 550;
export const drawTime = 300;

/** Nothing moves for a coach who asked for less motion, or while the browser tab is hidden and its timers are slowed. */
function still() {
  return document.hidden || Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
}

/** What little homie has drawn on the map. It is never part of the coach's drawings, their undo or what is saved. */
export function useHomieLayer() {
  const [layer, setLayer] = useState(nothing);
  // The run that is on, as what takes it one step further. Null when nothing is running.
  const run = useRef<(() => void) | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const stop = useCallback(() => {
    clearTimeout(timer.current);
    run.current = null;
  }, []);

  /** Marks an answer's facts one after another. `onStep` says which fact was just marked, so the panel can show it. */
  const play = useCallback((steps: Mark[][], { onStep }: { onStep: (step: number) => void }) => {
    stop();
    setLayer(nothing);
    let step = 0;
    let cursor: CursorMove | null = null;
    const marked = (count: number) => steps.slice(0, count).flat();

    // What `onStep` does can start another run or clear this one. This one then ends here.
    function done() {
      onStep(step++);
      if (run.current === advance) advance();
    }

    function advance() {
      if (step === steps.length) {
        run.current = null;
        setLayer({ marks: marked(step), state: null, cursor: cursor && !still() ? { ...cursor, leaving: true } : null });
        return;
      }
      const [first] = steps[step];
      if (!first || still()) return done();
      cursor = { from: cursor && cursor.to, to: first.points[0], started: performance.now(), leaving: false };
      setLayer({ marks: marked(step), state: "walking", cursor });
      timer.current = setTimeout(() => {
        setLayer({ marks: marked(step + 1), state: "drawing", cursor });
        timer.current = setTimeout(done, drawTime);
      }, moveTime);
    }

    run.current = advance;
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
      run.current?.();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      stop();
    };
  }, [stop]);

  return { layer, state: layer.state, play, show, clear };
}
