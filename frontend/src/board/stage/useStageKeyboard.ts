import { useEffect, type RefObject } from "react";
import { isTypingTarget } from "@/shell/hooks/isTypingTarget";
import { useAppStore } from "@/store";
import type { StageInteraction } from "./StageInteraction";

/** Elements that use Space and Enter themselves, so Space must not start a pan from them. */
function isActivatable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.closest(
      "button, a[href], summary, [role='button'], [role='tab'], [role='radio'], dialog, [role='dialog']",
    ) !== null
  );
}

const ARROW_STEP = 48;

/**
 * Board keyboard handling:
 *  - `+` / `=` zoom in, `-` / `_` zoom out, `0` fits the map again (anywhere except while typing);
 *  - hold Space to pan by dragging;
 *  - arrow keys pan while the board has focus (Shift: further);
 *  - the backtick key shows or hides the debug readout.
 * Browser shortcuts (anything with Ctrl, Cmd or Alt) are left alone.
 */
export function useStageKeyboard(
  interaction: RefObject<StageInteraction | null>,
  host: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;
      const store = useAppStore.getState();

      switch (event.key) {
        case "+":
        case "=":
          store.zoomBy(1.25);
          break;
        case "-":
        case "_":
          store.zoomBy(1 / 1.25);
          break;
        case "0":
          store.resetView();
          break;
        case "`":
          store.toggleDebug();
          break;
        case " ":
          if (isActivatable(event.target)) return;
          interaction.current?.setSpaceHeld(true);
          break;
        case "ArrowLeft":
        case "ArrowRight":
        case "ArrowUp":
        case "ArrowDown": {
          if (!host.current?.contains(document.activeElement)) return;
          const step = event.shiftKey ? ARROW_STEP * 4 : ARROW_STEP;
          // The arrow moves the view the way it points: right shows more of what is to the right.
          store.panBy(
            event.key === "ArrowLeft" ? step : event.key === "ArrowRight" ? -step : 0,
            event.key === "ArrowUp" ? step : event.key === "ArrowDown" ? -step : 0,
          );
          break;
        }
        default:
          return;
      }
      event.preventDefault();
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === " ") interaction.current?.setSpaceHeld(false);
    };
    const onBlur = () => interaction.current?.setSpaceHeld(false);

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [interaction, host]);
}
