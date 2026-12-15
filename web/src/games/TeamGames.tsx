import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { LoadingPlaceholder } from "../LoadingPlaceholder";
import { Link } from "react-router-dom";
import { TEAM_PAGE_SIZE, listEvaluationStatuses, listTeamGames, type TeamGameQuery } from "../api/client";
import type { components } from "../api/schema";
import { useApi } from "../api/useApi";
import { TeamLogo } from "../teams/TeamLogo";
import { GameCard } from "./GameCard";
import { ListEnd, type ListState } from "./MoreOnScroll";
import { gameCount, labelFor, labelText, teamFromKey, teamKey, teamLabels, type TeamLabel } from "./teamLabels";

export type LibraryTeam = components["schemas"]["LibraryTeam"];
type TeamOverview = components["schemas"]["TeamOverview"];
type Opponent = components["schemas"]["OpponentGames"];
type TeamGameList = components["schemas"]["TeamGames"];
type Order = NonNullable<TeamGameQuery["order"]>;
type Result = NonNullable<TeamGameQuery["result"]>;

type EvaluationStatuses = Awaited<ReturnType<typeof listEvaluationStatuses>>;

function mapLabel(name: string) {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

// A game with no saved evaluation is Not started. One whose saved evaluation can't be read has no status to show.
function cardStatus({ data, error }: { data?: EvaluationStatuses | null; error?: unknown }, gameId: string) {
  if (error || !data) return null;
  const status = data[gameId];
  return status === undefined ? "Not started" : status;
}

export function TeamName({ label }: { label: TeamLabel }) {
  return <>{label.name}{label.note && <small className="text-muted"> ({label.note})</small>}</>;
}

// The team's logo, or its initials when it has none.
export function TeamBadge({ team }: { team: LibraryTeam }) {
  return <TeamLogo name={team.name} className="my-team-initials" />;
}

export function TeamEmpty({ children, canAddGames }: { children: ReactNode; canAddGames: boolean }) {
  return (
    <div className="my-team-empty">
      <p>{children}</p>
      <Link className="my-team-button" to={canAddGames ? "/library/add" : "/library"}>
        {canAddGames ? "Add a game" : "Open Library"}
      </Link>
    </div>
  );
}

export function TeamDisclosure({ label, className, children, active, disabled, badge, icon }: {
  label: string;
  className: string;
  active?: boolean;
  disabled?: boolean;
  badge?: number;
  /** Shown before the label, as the board's grid of teams on "Other teams". */
  icon?: ReactNode;
  children: (close: () => void) => ReactNode;
}) {
  const id = useId();
  const [mode, setMode] = useState<"closed" | "open" | "restore-focus">("closed");
  const open = mode === "open";
  const filters = className === "my-team-filters";
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (mode === "restore-focus") trigger.current?.focus();
  }, [mode]);

  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setMode("closed");
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  function close() {
    setMode("restore-focus");
  }

  return (
    <div
      ref={root}
      className={`my-team-disclosure ${className}`}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.stopPropagation();
          close();
        }
      }}
      onBlur={({ currentTarget, relatedTarget }) => {
        // Tabbing out closes the panel, so it can't stay open over what comes next.
        if (open && relatedTarget instanceof Node && !currentTarget.contains(relatedTarget)) setMode("closed");
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="my-team-button"
        aria-label={badge ? `${label}, ${badge} active ${badge === 1 ? "filter" : "filters"}` : undefined}
        aria-expanded={open}
        aria-controls={id}
        data-active={active}
        disabled={disabled}
        onClick={() => setMode(open ? "closed" : "open")}
      >
        {/* Sort and filter has its filter icon and no arrow, as on the prototype; the team menu has the arrow. */}
        {filters && (
          <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" aria-hidden="true">
            <path d="M3 5.5h6m4 0h4m-14 9h2m4 0h8" />
            <circle cx="11" cy="5.5" r="2" />
            <circle cx="7" cy="14.5" r="2" />
          </svg>
        )}
        {icon}
        {label}
        {Boolean(badge) && <span className="library-filter-badge" aria-hidden="true">{badge}</span>}
        {!filters && (
          <svg className="my-team-chevron" width="12" height="8" viewBox="0 0 12 8" fill="none" stroke="currentColor" aria-hidden="true">
            <path d="m1 1 5 5 5-5" />
          </svg>
        )}
      </button>
      <div id={id} hidden={!open} className="my-team-panel">
        {open && children(close)}
      </div>
    </div>
  );
}

const results = [["all", "All"], ["win", "Wins"], ["loss", "Losses"]] as const;
const resultTags = { win: "Wins only", loss: "Losses only" } as const;
const orders = [["newest", "Newest first"], ["oldest", "Oldest first"]] as const;

export function GameOrderChoices({ selected, onSelect }: { selected: Order; onSelect: (order: Order) => void }) {
  return <FilterChoices label="Order" choices={orders} selected={selected} onSelect={onSelect} />;
}

export function FilterChoices<Value extends string>({ label, choices, selected, onSelect }: {
  label: string;
  choices: readonly (readonly [Value, string])[];
  selected: Value;
  onSelect: (value: Value) => void;
}) {
  return (
    <fieldset>
      <legend className="my-team-label">{label}</legend>
      <div className="my-team-segment">
        {choices.map(([value, text]) => (
          <button type="button" key={value} aria-pressed={selected === value}
            onClick={() => onSelect(value)}>{text}</button>
        ))}
      </div>
    </fieldset>
  );
}

// The globe on the "All" row and the tick on the chosen row follow the prototype's Sort and filter panel.
function AllTeamsIcon() {
  return (
    <span className="my-team-all-icon" aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5"
        strokeLinecap="round" strokeLinejoin="round">
        <circle cx="10" cy="10" r="7" />
        <path d="M3 10h14M10 3c2.2 2.2 3 4.5 3 7s-.8 4.8-3 7c-2.2-2.2-3-4.5-3-7s.8-4.8 3-7z" />
      </svg>
    </span>
  );
}

function ChosenTick() {
  return (
    <svg className="my-team-tick" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 7.4l3 3 6-6.4" />
    </svg>
  );
}

export function GameFilterPanel({
  teamLabel, allTeamsLabel, teams, selectedTeam, onTeam, totalGames, maps, map, onMap,
  children, reset, close, toggleSelected = false,
  labels = teamLabels(teams.filter((team) => team.id), teams),
}: {
  teamLabel: string;
  allTeamsLabel: string;
  teams: Opponent[];
  labels?: Map<string, TeamLabel>;
  selectedTeam?: string;
  onTeam: (team: string | undefined) => void;
  totalGames: number;
  maps: string[];
  map?: string;
  onMap: (map: string | undefined) => void;
  children: ReactNode;
  reset: () => void;
  close: () => void;
  toggleSelected?: boolean;
}) {
  return (
    <>
      <fieldset className="my-team-opponents">
        <legend className="my-team-label">{teamLabel}</legend>
        <div className="my-team-opponent-list">
          <button type="button" aria-pressed={!selectedTeam} onClick={() => onTeam(undefined)}>
            <AllTeamsIcon />
            <span>{allTeamsLabel}</span>
            <span className="my-team-option-count">{totalGames}<span className="sr-only">{totalGames === 1 ? " game" : " games"}</span></span>
            {!selectedTeam && <ChosenTick />}
          </button>
          {teams.map((team) => {
            const key = teamKey(team);
            const label = labels.get(key);
            return (
              <button
                type="button" key={key} aria-pressed={key === selectedTeam}
                onClick={() => onTeam(toggleSelected && key === selectedTeam ? undefined : key)}
              >
                <TeamBadge team={team} />
                <span>{label && <TeamName label={label} />}</span>
                <span className="my-team-option-count">
                  {team.games}<span className="sr-only">{team.games === 1 ? " game" : " games"}</span>
                </span>
                {key === selectedTeam && <ChosenTick />}
              </button>
            );
          })}
        </div>
      </fieldset>
      <div className="my-team-filter-options">
        <fieldset>
          <legend className="my-team-label">Map</legend>
          <div className="my-team-map-buttons">
            <button type="button" aria-pressed={!map} onClick={() => onMap(undefined)}>All maps</button>
            {maps.map((name) => {
              // The service ignores letter case in map names, and the spelling it lists can change with a newer game.
              const chosen = name.toLowerCase() === map?.toLowerCase();
              return (
                <button type="button" key={name} aria-pressed={chosen}
                  onClick={() => onMap(toggleSelected && chosen ? undefined : name)}>{mapLabel(name)}</button>
              );
            })}
          </div>
        </fieldset>
        {children}
      </div>
      <div className="my-team-filter-footer">
        <button type="button" onClick={reset}>Reset filters</button>
        <button type="button" onClick={close}>Done</button>
      </div>
    </>
  );
}

/** The cards of one choice of filters. The next page loads as the coach scrolls near the end of the list. */
function GameCardPages({ first, loadPage, filtered, card }: {
  first: TeamGameList;
  loadPage: (offset: number, signal: AbortSignal) => Promise<TeamGameList>;
  filtered: boolean;
  card: (result: TeamGameList["games"][number]) => ReactNode;
}) {
  const [later, setLater] = useState<TeamGameList["games"]>([]);
  const [state, setState] = useState<ListState>("ready");
  // The page that is loading, so the end of the list coming into view again never asks for it twice.
  const pending = useRef<AbortController>(null);
  const [exhausted, setExhausted] = useState(false);
  useEffect(() => () => pending.current?.abort(), []);

  const games = [...first.games, ...later];
  const total = exhausted ? games.length : Math.max(first.matching_games, games.length);

  async function loadMore() {
    if (pending.current || games.length >= total) return;
    const controller = new AbortController();
    pending.current = controller;
    setState("loading");
    try {
      const page = await loadPage(games.length, controller.signal);
      const shown = new Set(games.map(({ game }) => game.id));
      const added = page.games.filter(({ game }) => !shown.has(game.id));
      setLater((previous) => [...previous, ...added]);
      // The Library can lose games while the coach scrolls. An empty page is the end of the list.
      if (!added.length) setExhausted(true);
      setState("ready");
    } catch {
      if (!controller.signal.aborted) setState("failed");
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }

  return (
    <>
      <ul className="my-team-game-grid" aria-label="Games" role="list">
        {games.map((result) => <li key={result.game.id}>{card(result)}</li>)}
      </ul>
      <ListEnd
        shown={games.length} total={total} pageSize={TEAM_PAGE_SIZE} state={state}
        filtered={filtered} onMore={() => void loadMore()}
      />
    </>
  );
}

export function TeamGames({ overview, labels, source, coachTeamId, canAddGames }: {
  overview: TeamOverview;
  labels: Map<string, TeamLabel>;
  source: TeamGameQuery["source"];
  coachTeamId: string;
  canAddGames: boolean;
}) {
  const [opponent, setOpponent] = useState<string>();
  const [map, setMap] = useState<string>();
  const [result, setResult] = useState<Result>("all");
  const [order, setOrder] = useState<Order>("newest");
  const heading = useRef<HTMLHeadingElement>(null);
  const teamId = overview.team.id;
  const filtered = Boolean(opponent || map || result !== "all");
  const custom = filtered || order !== "newest";
  // The cards for one choice of filters, a page at a time from the newest (or oldest) game on.
  const loadPage = useCallback((offset: number, signal: AbortSignal) => {
    const chosen = teamFromKey(opponent);
    return listTeamGames(teamId, {
      source, limit: TEAM_PAGE_SIZE, offset, opponent: chosen.id, opponent_name: chosen.name, map_name: map, result, order,
    }, signal);
  }, [teamId, source, opponent, map, result, order]);
  // The overview already holds the first page without filters.
  const loadFirst = useCallback((signal: AbortSignal) => (
    custom ? loadPage(0, signal) : Promise.resolve(overview.game_list)
  ), [custom, loadPage, overview.game_list]);
  const matches = useApi(loadFirst);
  const evaluations = useApi(listEvaluationStatuses);
  const games = custom ? matches.data : overview.game_list;
  const loading = custom && matches.loading;
  const opponentLabel = opponent && labels.get(opponent);
  const opponentTeam = overview.opponents.find((team) => teamKey(team) === opponent);
  const tags: (false | undefined | "" | { label: string; team?: LibraryTeam; remove: () => void })[] = [
    opponentLabel && { label: labelText(opponentLabel), team: opponentTeam, remove: () => setOpponent(undefined) },
    map && { label: mapLabel(map), remove: () => setMap(undefined) },
    result !== "all" && { label: resultTags[result], remove: () => setResult("all") },
    order !== "newest" && { label: "Oldest first", remove: () => setOrder("newest") },
  ];

  function reset() {
    setOpponent(undefined);
    setMap(undefined);
    setResult("all");
    setOrder("newest");
  }

  // Removing a tag or resetting an empty list removes the button that did it, so the keyboard carries on from here.
  function removeWith(change: () => void) {
    change();
    heading.current?.focus();
  }

  if (overview.game_list.total_games === 0) {
    return (
      <section className="my-team-games" aria-labelledby="my-team-games">
        <div className="my-team-section-bar"><h2 id="my-team-games">Games</h2></div>
        <TeamEmpty canAddGames={canAddGames}>No games for your team yet.</TeamEmpty>
      </section>
    );
  }

  return (
    <section className="my-team-games" aria-labelledby="my-team-games">
      <div className="my-team-section-bar my-team-games-bar">
        <h2 id="my-team-games" ref={heading} tabIndex={-1}>Games</h2>
        {custom && (
          <ul className="my-team-tags" aria-label="Active filters" role="list">
            {tags.map((tag, index) => tag && (
              <li key={index}>
                <button type="button" aria-label={`Remove ${tag.label}`} onClick={() => removeWith(tag.remove)}>
                  {tag.team && <TeamBadge team={tag.team} />}
                  {tag.label} <span className="my-team-tag-remove" aria-hidden="true">×</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="my-team-games-actions">
          <p className="my-team-game-count text-muted" role="status">
            {loading ? "Loading games…" : games && (filtered
              ? `${games.matching_games} of ${gameCount(games.total_games)}`
              : gameCount(games.total_games))}
          </p>
          <TeamDisclosure label="Sort and filter" className="my-team-filters" active={custom}>
            {(close) => (
              <GameFilterPanel
                teamLabel="Opponent"
                allTeamsLabel="All opponents"
                teams={overview.opponents}
                labels={labels}
                selectedTeam={opponent}
                onTeam={setOpponent}
                totalGames={overview.game_list.total_games}
                maps={overview.maps}
                map={map}
                onMap={setMap}
                reset={reset}
                close={close}
                toggleSelected
              >
                <FilterChoices label="Result" choices={results} selected={result} onSelect={setResult} />
                <GameOrderChoices selected={order} onSelect={setOrder} />
              </GameFilterPanel>
            )}
          </TeamDisclosure>
        </div>
      </div>
      {custom && matches.error && <p role="alert">{matches.error.message}</p>}
      {loading && <LoadingPlaceholder variant="cards" label="Loading game cards…" />}
      {!loading && games?.matching_games === 0 && (
        <div className="my-team-empty">
          <p>No games match these filters</p>
          <button type="button" className="my-team-button" onClick={() => removeWith(reset)}>Reset filters</button>
        </div>
      )}
      {!loading && games && games.matching_games > 0 && (
        // A new choice of filters starts the list again from its first page.
        <GameCardPages
          key={JSON.stringify([opponent, map, result, order])}
          first={games}
          loadPage={loadPage}
          filtered={filtered}
          card={({ game, outcome }) => (
            <GameCard
              game={game}
              outcome={outcome}
              status={evaluations.loading ? "Not started" : cardStatus(evaluations, game.id)}
              coachTeamId={coachTeamId}
              labelOf={(team) => labelFor(labels, team)}
              team={overview.team}
            />
          )}
        />
      )}
    </section>
  );
}
