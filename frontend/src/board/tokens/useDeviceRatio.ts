import { useSyncExternalStore } from "react";

function subscribe(listener: () => void): () => void {
  if (typeof window.matchMedia !== "function") return () => undefined;
  let query: MediaQueryList | undefined;
  let stop = () => undefined as void;
  const watch = () => {
    query = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    const onChange = () => {
      listener();
      stop();
      watch();
    };
    query.addEventListener("change", onChange, { once: true });
    const watched = query;
    stop = () => watched.removeEventListener("change", onChange);
  };
  watch();
  return () => stop();
}

/** The device pixel ratio, updated when the window moves to a screen with another ratio or the browser zooms. */
export function useDeviceRatio(): number {
  return useSyncExternalStore(subscribe, () => window.devicePixelRatio || 1);
}
