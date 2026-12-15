import { useEffect, useEffectEvent, useRef } from "react";
import { LoadingPlaceholder } from "../LoadingPlaceholder";
import { gameCount } from "./teamLabels";

// The next games start loading this far before the end of the list comes into view, so they are usually in by the
// time the coach scrolls down to them.
const AHEAD = "0px 0px 800px 0px";

const canWatch = () => typeof IntersectionObserver !== "undefined";

/**
 * Calls `onNear` when the returned element comes near the window while `active`. It looks again whenever more of the
 * list is shown (`shown`) or it becomes active again after a page loads: a browser says at once whether a newly watched
 * element is near, so an end that is still near after the new cards keeps loading until the window is filled.
 */
function useNearEnd<T extends Element>(active: boolean, shown: number, onNear: () => void) {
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
  }, [active, shown]);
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
  const end = useNearEnd<HTMLDivElement>(more && state === "ready", shown, onMore);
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
