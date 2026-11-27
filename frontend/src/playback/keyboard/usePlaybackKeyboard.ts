import { useEffect } from "react";
import { isTypingTarget } from "@/shell/hooks/isTypingTarget";
import { useAppStore } from "@/store";
import { playbackClock } from "../clock/playbackClock";
import { nextEventTime, previousEventTime } from "../engine/events";
import { getRoundIndex } from "../engine/roundIndex";

/** Step sizes of the arrow keys, in ms (Shift for the larger one). */
export const STEP_MS = 1000;
export const BIG_STEP_MS = 5000;

/** Elements that use Space themselves (a click), so the global Space must stay out of their way. */
function isActivatable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.closest(
      "button, a[href], summary, [role='button'], [role='tab'], [role='radio'], dialog, [role='dialog']",
    ) !== null
  );
}

/** True while the board (which pans with the arrow keys) has the focus. */
function boardHasFocus(): boolean {
  const active = document.activeElement;
  return active instanceof HTMLElement && active.closest("[data-testid='board-stage']") !== null;
}

/**
 * Playback keys, on the whole window and ignored while typing in a field or with Ctrl, Cmd or Alt held:
 *  - Space: play / pause. The stage uses Space + drag to pan, so this fires on release only, and only if no pointer
 *    button went down while Space was held. Not when a button has focus (Space clicks it);
 *  - Left / Right: back / forward 1 s (Shift: 5 s). Not while the board has focus: there they pan the view;
 *  - `,` and `.`: the previous and next event;
 *  - `[` and `]`: the previous and next round.
 * Letters stay free for the tools (V, T, A, L, P, R, C, N, E).
 */
export function usePlaybackKeyboard(): void {
  useEffect(() => {
    let space: { dragged: boolean } | null = null;

    const hasRounds = () => (useAppStore.getState().match?.rounds.length ?? 0) > 0;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTypingTarget(event.target) || !hasRounds()) return;
      const store = useAppStore.getState();

      switch (event.key) {
        case " ":
          if (isActivatable(event.target)) return;
          if (!event.repeat) space = { dragged: false };
          event.preventDefault();
          return;
        case "ArrowLeft":
        case "ArrowRight": {
          if (boardHasFocus()) return;
          const size = event.shiftKey ? BIG_STEP_MS : STEP_MS;
          store.step(event.key === "ArrowLeft" ? -size : size);
          break;
        }
        case ",":
        case ".": {
          const round = store.match ? getRoundIndex(store.match, store.roundIndex) : null;
          if (!round) return;
          const now = playbackClock.getTime();
          // Close to an event already (just jumped to it): the next press goes on to the one after.
          const target = event.key === "," ? previousEventTime(round, now, 50) : nextEventTime(round, now, 1);
          if (target !== null) store.seek(store.roundIndex, target);
          break;
        }
        case "[":
          store.goToRound(store.roundIndex - 1);
          break;
        case "]":
          store.goToRound(store.roundIndex + 1);
          break;
        default:
          return;
      }
      event.preventDefault();
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key !== " " || !space) return;
      const { dragged } = space;
      space = null;
      if (dragged || isTypingTarget(event.target) || isActivatable(event.target)) return;
      useAppStore.getState().togglePlay();
    };

    // Any press while Space is held is a pan, not a play / pause.
    const onPointerDown = () => {
      if (space) space.dragged = true;
    };
    const onBlur = () => {
      space = null;
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("blur", onBlur);
    };
  }, []);
}
