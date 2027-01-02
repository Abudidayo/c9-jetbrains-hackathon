import { useCallback, useState } from "react";
import { animated, fullPageTime, narrowWindow } from "./fullPage";

/** Where the evaluation is: closed, open beside the map, or filling the review. */
export type EvaluationPlace = "closed" | "open" | "full";

/**
 * Whether the evaluation is open, and whether it fills the review. `place` can be read and `setPlace` called from
 * outside the evaluation, as when someone else's page is followed (docs/LIVE_SHARING.md).
 */
export function useEvaluationPlace(open: boolean, setOpen: (open: boolean) => void) {
  const [fullChosen, setFullChosen] = useState(false);
  // Closing the evaluation puts it back beside the map for the next time it opens.
  if (!open && fullChosen) setFullChosen(false);
  const full = open && fullChosen;
  const place: EvaluationPlace = !open ? "closed" : full ? "full" : "open";

  const setPlace = useCallback((next: EvaluationPlace) => {
    // A narrow window has no full page: the evaluation stays under the map, and the map stays in use.
    setFullChosen(next === "full" && !window.matchMedia?.(narrowWindow).matches);
    if ((next === "closed") === open) setOpen(next !== "closed");
  }, [open, setOpen]);

  /** Shrinks a full page back beside the map, then does what was asked: it opens a snapshot or a note's moment. */
  const afterShrink = useCallback((then: () => void) => {
    if (!full) return then();
    setFullChosen(false);
    if (!animated()) then();
    else setTimeout(then, fullPageTime);
  }, [full]);

  return { place, full, setFull: setFullChosen, setPlace, afterShrink };
}
