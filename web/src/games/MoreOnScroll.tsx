import { useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useLocation, useNavigationType } from "react-router-dom";
import { LoadingPlaceholder } from "../LoadingPlaceholder";
import { GameListHistory } from "./gameListAddress";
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
      <button type="button" className="my-team-button button-quiet" onClick={onRetry}>Try again</button>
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
        <button type="button" className="my-team-button button-quiet game-list-show" onClick={onMore}>Show more games</button>
      )}
      {!more && total > pageSize && (
        <p className="game-list-end">
          {filtered ? `All ${total} matching ${total === 1 ? "game" : "games"} shown` : `All ${gameCount(total)} shown`}
        </p>
      )}
    </>
  );
}

type Card = { game: { id: string }; room?: string | null };
// A game someone shared is a card of its own beside the coach's card of the same game.
const cardKey = ({ game, room }: Card) => room ? `${game.id} ${room}` : game.id;

/** One page of a list of game cards, with the count of every game that matches. */
export interface GamePage<Item> {
  games: Item[];
  matching_games: number;
}

/**
 * The cards of one answer, such as one choice of filters: the first page, then the next as the coach scrolls near the
 * end of the list. Give each answer its own `key`, so a new one starts again from its first page.
 */
export function GameCardPages<Item extends Card>({
  first, loadPage, pageSize, filtered, card, className, query, lead, busy, paused = false, readyToRestore = true,
}: {
  first: GamePage<Item>;
  loadPage: (offset: number, signal: AbortSignal) => Promise<GamePage<Item>>;
  pageSize: number;
  filtered: boolean;
  card: (item: Item) => ReactNode;
  className: string;
  query: string;
  /** Shown before the cards, in the same list. */
  lead?: ReactNode;
  busy?: boolean;
  /** Loads no further page, and drops the one on its way, while a new answer that will replace this one loads. */
  paused?: boolean;
  /** The other content above the list has settled, so the cards are in their final positions. */
  readyToRestore?: boolean;
}) {
  const { key: entry } = useLocation();
  const navigation = useNavigationType();
  const visits = useContext(GameListHistory);
  // Fetch the cards again on return so their evaluation status is current.
  const saved = navigation === "POP" ? visits?.get(entry) : undefined;
  const returning = saved?.query === query ? saved : undefined;
  const restored = useRef<string>(null);
  const list = useRef<HTMLUListElement>(null);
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
  const needsPages = Boolean(returning && games.length < Math.min(returning.shown, total));
  const restoring = Boolean(returning && (paused || !readyToRestore || (needsPages && state !== "failed")));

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
      const shown = new Set(games.map(cardKey));
      const added = page.games.filter((item) => !shown.has(cardKey(item)));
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

  const askForPage = useEffectEvent(() => void loadMore());
  useEffect(() => {
    if (!restoring || !needsPages || paused || state !== "ready") return;
    // Start after this mount so Strict Mode's cleanup cannot cancel the first restore request.
    const timer = window.setTimeout(askForPage, 0);
    return () => window.clearTimeout(timer);
  }, [restoring, needsPages, paused, state, games.length]);

  useLayoutEffect(() => {
    if (!returning || restoring || !list.current || restored.current === entry) return;
    restored.current = entry;
    const card = Array.from(list.current.querySelectorAll(".game-card")).find((link) =>
      link.getAttribute("href") === returning.href);
    const row = card?.parentElement;
    const top = row ? window.scrollY + row.getBoundingClientRect().top - returning.offset : returning.scroll;
    window.scrollTo(0, top);
  }, [entry, returning, restoring]);

  function remember(event: MouseEvent<HTMLUListElement>) {
    if (!visits || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = (event.target as Element).closest("a.game-card");
    const href = link?.getAttribute("href");
    if (!href || !link?.parentElement) return;
    visits.set(entry, {
      query, shown: games.length, href, offset: link.parentElement.getBoundingClientRect().top, scroll: window.scrollY,
    });
  }

  if (restoring) return <LoadingPlaceholder variant="cards" label="Loading games…" className="game-list-more" />;

  return (
    <>
      <ul ref={list} className={className} aria-label="Games" role="list" aria-busy={busy}
        data-returned={Boolean(returning) || undefined} onClickCapture={remember}>
        {lead}
        {games.map((item) => <li key={cardKey(item)}>{card(item)}</li>)}
      </ul>
      <ListEnd
        shown={games.length} total={total} pageSize={pageSize} state={state}
        filtered={filtered} paused={paused} onMore={() => void loadMore()}
      />
    </>
  );
}
