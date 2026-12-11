import { useSyncExternalStore } from "react";

// Below this width the top bar has no room for the match beside the navigation, so the review shows it in its own
// bar above the tabs instead.
const ROOMY_HEADER = "(min-width: 1100px)";

function subscribe(onChange: () => void) {
  if (typeof window.matchMedia !== "function") return () => {};
  const query = window.matchMedia(ROOMY_HEADER);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

const roomy = () => typeof window.matchMedia !== "function" || window.matchMedia(ROOMY_HEADER).matches;

/** Whether the app's top bar is wide enough to hold the match details. */
export function useRoomyHeader() {
  return useSyncExternalStore(subscribe, roomy);
}
