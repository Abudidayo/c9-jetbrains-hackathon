import { useEffect, useState, useSyncExternalStore } from "react";
import { animations, type HomieSide, type HomieState, type Track } from "./art";
import { Picture } from "./Picture";

const motionAllowed = "(prefers-reduced-motion: no-preference)";
function onMotionChange(changed: () => void) {
  const motion = window.matchMedia?.(motionAllowed);
  motion?.addEventListener("change", changed);
  return () => motion?.removeEventListener("change", changed);
}

/** One track of pictures, playing from its start, or its still picture with reduced motion. */
function Playing({ track }: { track: Track }) {
  const moves = useSyncExternalStore(onMotionChange, () => window.matchMedia?.(motionAllowed)?.matches ?? false);
  const [step, setStep] = useState(0);
  useEffect(() => {
    const last = step === track.steps.length - 1;
    if (!moves || track.steps.length === 1 || (last && track.once)) return;
    // zero-ok: the number of a step, not a count
    const next = last ? track.loop ?? 0 : step + 1;
    const timer = window.setTimeout(() => setStep(next), track.steps[step]![1]);
    return () => window.clearTimeout(timer);
  }, [moves, step, track]);
  return <Picture name={moves ? track.steps[step]![0] : track.still} />;
}

/**
 * Little homie, doing what `state` says. Its box is 64 x 52 px, two for each pixel of the art, with its feet 32 px from
 * the left and 48 px down. When it draws, the pencil's tip is at that point, and when it writes, the top of its head.
 * It holds no state of its own: whoever shows it says what it is doing.
 */
export function LittleHomie({ state, side }: { state: HomieState; side?: HomieSide }) {
  const turned = side && `${state} ${side}` as const;
  const name = turned && animations[turned] ? turned : state;
  const { body, effect } = animations[name]!;
  return (
    <svg className="little-homie" data-state={state} viewBox="-16 -24 32 26" width="64" height="52" overflow="visible"
      stroke="none" shapeRendering="crispEdges" aria-hidden="true">
      <Playing key={name} track={body} />
      {effect && (
        <g key={`${name} effect`} transform={`translate(${effect.at.join(" ")})`}>
          <Playing track={effect} />
        </g>
      )}
    </svg>
  );
}
