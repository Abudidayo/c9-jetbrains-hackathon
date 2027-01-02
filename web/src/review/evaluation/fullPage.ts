/** How long the evaluation takes to fill the review or go back beside the map. */
export const fullPageTime = 280;

export function reducedMotion() {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Whether the move between the column and the full page is animated: not under reduced motion, nor without animations. */
export const animated = () => typeof Element.prototype.animate === "function" && !reducedMotion();

/** A window too narrow for the full page: the evaluation already fills the width under the map (evaluation.css). */
export const narrowWindow = "(max-width: 760px)";
