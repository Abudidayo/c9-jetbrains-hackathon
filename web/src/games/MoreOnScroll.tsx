import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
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

export function GameListError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="game-list-failed">
      <p className="form-notice form-error" role="alert">{message}</p>
      <button type="button" className="my-team-button" onClick={onRetry}>Try again</button>
    </div>
  );
}

/**
 * What follows a list of game cards that grows as the coach scrolls: placeholder cards while the next ones load, a
 * way to try again when they couldn't, and a quiet line once every game is shown.
 */
export function ListEnd({ shown, total, pageSize, state, onMore, filtered = false, paused = false }: {
  shown: number;
  total: number;
  pageSize: number;
  state: ListState;
  onMore: () => void;
  filtered?: boolean;
  /** Asks for nothing more for now, as while the list it ends is about to be replaced. */
  paused?: boolean;
}) {
  const more = shown < total;
  const end = useNearEnd<HTMLDivElement>(more && state === "ready" && !paused, shown, onMore);
  return (
    <>
      <div ref={end} className="game-list-watch" aria-hidden="true" />
      {more && state === "loading" && (
        <LoadingPlaceholder variant="cards" label="Loading more games…" className="game-list-more" />
      )}
      {more && state === "failed" && (
        <GameListError message="The next games could not be loaded." onRetry={onMore} />
      )}
      {/* Without a way to watch the scroll, the coach asks for the next games. */}
      {more && state === "ready" && !paused && !canWatch() && (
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

/** One page of a list of game cards, with the count of every game that matches. */
export interface GamePage<Item> {
  games: Item[];
  matching_games: number;
}

/**
 * The cards of one answer, such as one choice of filters: the first page, then the next as the coach scrolls near the
 * end of the list. Give each answer its own `key`, so a new one starts again from its first page.
 */
export function GameCardPages<Item extends { game: { id: string } }>({
  first, loadPage, pageSize, filtered, card, className, lead, busy, paused = false,
}: {
  first: GamePage<Item>;
  loadPage: (offset: number, signal: AbortSignal) => Promise<GamePage<Item>>;
  pageSize: number;
  filtered: boolean;
  card: (item: Item) => ReactNode;
  className: string;
  /** Shown before the cards, in the same list. */
  lead?: ReactNode;
  busy?: boolean;
  /** Loads no further page, and drops the one on its way, while a new answer that will replace this one loads. */
  paused?: boolean;
}) {
  const [later, setLater] = useState<Item[]>([]);
  const [state, setState] = useState<ListState>("ready");
  // The page that is loading, so the end of the list coming into view again never asks for it twice.
  const pending = useRef<AbortController>(null);
  const [exhausted, setExhausted] = useState(false);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (paused) pending.current?.abort();
  }, [paused]);

  const games = [...first.games, ...later];
  const total = exhausted ? games.length : Math.max(first.matching_games, games.length);

  async function loadMore() {
    if (paused || pending.current || games.length >= total) return;
    const controller = new AbortController();
    pending.current = controller;
    setState("loading");
    try {
      const page = await loadPage(games.length, controller.signal);
      // A page asked for before the list was paused or replaced is never added to it.
      if (controller.signal.aborted) {
        setState("ready");
        return;
      }
      const shown = new Set(games.map(({ game }) => game.id));
      const added = page.games.filter(({ game }) => !shown.has(game.id));
      setLater((previous) => [...previous, ...added]);
      // The Library can lose games while the coach scrolls. An empty page is the end of the list.
      if (!added.length) setExhausted(true);
      setState("ready");
    } catch {
      setState(controller.signal.aborted ? "ready" : "failed");
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }

  return (
    <>
      <ul className={className} aria-label="Games" role="list" aria-busy={busy}>
        {lead}
        {games.map((item) => <li key={item.game.id}>{card(item)}</li>)}
      </ul>
      <ListEnd
        shown={games.length} total={total} pageSize={pageSize} state={state}
        filtered={filtered} paused={paused} onMore={() => void loadMore()}
      />
    </>
  );
}
