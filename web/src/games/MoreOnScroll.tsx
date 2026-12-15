import { useEffect, useEffectEvent, useRef } from "react";
import { LoadingPlaceholder } from "../LoadingPlaceholder";
import { gameCount } from "./teamLabels";

// The next games start loading this far before the end of the list comes into view, so they are usually in by the
// time the coach scrolls down to them.
const AHEAD = "0px 0px 800px 0px";

const canWatch = () => typeof IntersectionObserver !== "undefined";

/**
 * Calls `onNear` when the returned element comes near the window while `active`. Going inactive and active again
 * (while a page loads) looks again, so a tall window that still shows the end keeps loading until it is filled.
 */
function useNearEnd<T extends Element>(active: boolean, onNear: () => void) {
  const end = useRef<T>(null);
  const near = useEffectEvent(onNear);
  useEffect(() => {
    const element = end.current;
    if (!active || !element || !canWatch()) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) near();
    }, { rootMargin: AHEAD });
    observer.observe(element);
    return () => observer.disconnect();
  }, [active]);
  return end;
}

export type ListState = "ready" | "loading" | "failed";

/**
 * What follows a list of game cards that grows as the coach scrolls: placeholder cards while the next ones load, a
 * way to try again when they couldn't, and a quiet line once every game is shown.
 */
export function ListEnd({ shown, total, pageSize, state, onMore, filtered = false }: {
  shown: number;
  total: number;
  pageSize: number;
  state: ListState;
  onMore: () => void;
  filtered?: boolean;
}) {
  const more = shown < total;
  const end = useNearEnd<HTMLDivElement>(more && state === "ready", onMore);
  return (
    <>
      <div ref={end} className="game-list-watch" aria-hidden="true" />
      {more && state === "loading" && (
        <LoadingPlaceholder variant="cards" label="Loading more games…" className="game-list-more" />
      )}
      {more && state === "failed" && (
        <div className="game-list-failed" role="alert">
          <p>The next games could not be loaded.</p>
          <button type="button" className="my-team-button" onClick={onMore}>Try again</button>
        </div>
      )}
      {/* Without a way to watch the scroll, the coach asks for the next games. */}
      {more && state === "ready" && !canWatch() && (
        <button type="button" className="my-team-button game-list-show" onClick={onMore}>Show more games</button>
      )}
      {!more && total > pageSize && (
        <p className="game-list-end">
          {filtered ? `All ${total} matching ${total === 1 ? "game" : "games"} shown` : `All ${gameCount(total)} shown`}
        </p>
      )}
    </>
  );
}
