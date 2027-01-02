import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { LoadingPlaceholder } from "../LoadingPlaceholder";
import { Link } from "react-router-dom";
import { TEAM_PAGE_SIZE, listEvaluationStatuses, listTeamGames, type TeamGameQuery } from "../api/client";
import type { components } from "../api/schema";
import { useApi } from "../api/useApi";
import { useSharedGames } from "../share/sharedGames";
import { TeamLogo } from "../teams/TeamLogo";
import { GameCard } from "./GameCard";
import { GameCardPages, GameListError } from "./MoreOnScroll";
import { clearTeamGameFilters, mapInAddress, teamAddressName, teamInAddress, useGameListAddress } from "./gameListAddress";
import { useRetryableApi } from "./useRetryableApi";
import { Icon } from "./Icon";
import { gameCount, labelFor, labelText, mapLabel, teamFromKey, teamKey, teamLabels, type TeamLabel } from "./teamLabels";

export type LibraryTeam = components["schemas"]["LibraryTeam"];
type TeamOverview = components["schemas"]["TeamOverview"];
type Opponent = components["schemas"]["OpponentGames"];
type Order = NonNullable<TeamGameQuery["order"]>;
type Result = NonNullable<TeamGameQuery["result"]>;

type EvaluationStatuses = Awaited<ReturnType<typeof listEvaluationStatuses>>;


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
      <Link className="my-team-button button-quiet" to={canAddGames ? "/library/add" : "/library"}>
        {canAddGames ? "Add a game" : "Open Library"}
      </Link>
    </div>
  );
}

export function TeamDisclosure({ label, name, className, children, active, disabled, badge, icon }: {
  label: string;
  /** What a screen reader hears when the words on the button aren't enough on their own. */
  name?: string;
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
        className="my-team-button button-quiet"
        aria-label={badge ? `${label}, ${badge} active ${badge === 1 ? "filter" : "filters"}` : name}
        aria-expanded={open}
        aria-controls={id}
        data-active={active}
        disabled={disabled}
        onClick={() => setMode(open ? "closed" : "open")}
      >
        {/* Sort and filter has its filter icon and no arrow, as on the prototype; the team menu has the arrow. */}
        {filters && <Icon name="sliders" />}
        {icon}
        <span className="my-team-button-words">{label}</span>
        {Boolean(badge) && <span className="library-filter-badge" aria-hidden="true">{badge}</span>}
        {!filters && <Icon name="chevron" size={14} className="my-team-chevron" />}
      </button>
      <div id={id} hidden={!open} className="my-team-panel popup-surface">
        {open && children(close)}
      </div>
    </div>
  );
}

const results = [["all", "All"], ["win", "Won"], ["loss", "Lost"]] as const;
const resultTags = { win: "Won", loss: "Lost" } as const;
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
      <div className="my-team-chips">
        {choices.map(([value, text]) => (
          <button type="button" key={value} aria-pressed={selected === value}
            onClick={() => onSelect(value)}>{text}</button>
        ))}
      </div>
    </fieldset>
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
            <span>{allTeamsLabel}</span>
            <span className="my-team-option-count">{totalGames}<span className="sr-only">{totalGames === 1 ? " game" : " games"}</span></span>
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
                <span title={label && labelText(label)}>{label && <TeamName label={label} />}</span>
                <span className="my-team-option-count">
                  {team.games}<span className="sr-only">{team.games === 1 ? " game" : " games"}</span>
                </span>
              </button>
            );
          })}
        </div>
      </fieldset>
      <div className="my-team-filter-options">
        <fieldset>
          <legend className="my-team-label">Map</legend>
          <div className="my-team-chips">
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
        <button type="button" className="button-quiet" onClick={reset}>Reset</button>
        <button type="button" className="button-main" onClick={close}>Done</button>
      </div>
    </>
  );
}

export function TeamGames({ overview, labels, source, canAddGames, readyToRestore }: {
  overview: TeamOverview;
  labels: Map<string, TeamLabel>;
  source: TeamGameQuery["source"];
  canAddGames: boolean;
  readyToRestore: boolean;
}) {
  const { address, update } = useGameListAddress();
  const opponentTeam = teamInAddress(address.get("opponent"), overview.opponents, labels);
  const opponent = opponentTeam && teamKey(opponentTeam);
  const map = mapInAddress(address.get("map"), overview.maps);
  const result = results.find(([value]) => value === address.get("result"))?.[0] ?? "all";
  const order = address.get("order") === "oldest" ? "oldest" : "newest";

  const setOpponent = (key?: string) => update({ opponent: teamAddressName(labels, key) });
  const setMap = (name?: string) => update({ map: name });
  const setResult = (value: Result) => update({ result: value === "all" ? undefined : value });
  const setOrder = (value: Order) => update({ order: value === "newest" ? undefined : value });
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
  const matches = useRetryableApi(loadFirst);
  const evaluations = useApi(listEvaluationStatuses);
  // Someone else can change the evaluation of a game the coach shares, and on the hosted site it is kept with the game.
  const sharing = useSharedGames();
  const games = custom ? matches.data : overview.game_list;
  const loading = custom && matches.loading;
  const opponentLabel = opponent && labels.get(opponent);
  const tags: (false | undefined | "" | { label: string; team?: LibraryTeam; remove: () => void })[] = [
    opponentLabel && { label: labelText(opponentLabel), team: opponentTeam, remove: () => setOpponent(undefined) },
    map && { label: mapLabel(map), remove: () => setMap(undefined) },
    result !== "all" && { label: resultTags[result], remove: () => setResult("all") },
    order !== "newest" && { label: "Oldest first", remove: () => setOrder("newest") },
  ];

  function reset() {
    update(clearTeamGameFilters);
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
                  <span>{tag.label}</span>
                  <Icon name="close" size={12} />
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
      {custom && matches.error && <GameListError message={matches.error.message} onRetry={matches.retry} />}
      {loading && <LoadingPlaceholder variant="cards" label="Loading game cards…" />}
      {!loading && games?.matching_games === 0 && (
        <div className="my-team-empty">
          <p>No games match these filters.</p>
          <button type="button" className="my-team-button button-quiet" onClick={() => removeWith(reset)}>Clear filters</button>
        </div>
      )}
      {!loading && games && games.matching_games > 0 && (
        // A new choice of filters starts the list again from its first page.
        <GameCardPages
          key={JSON.stringify([opponent, map, result, order])}
          first={games}
          loadPage={loadPage}
          pageSize={TEAM_PAGE_SIZE}
          className="my-team-game-grid"
          filtered={filtered}
          query={JSON.stringify([teamId, source, opponent, map, result, order])}
          readyToRestore={readyToRestore}
          card={({ game, outcome }) => (
            <GameCard
              game={game}
              outcome={outcome}
              status={sharing.ownStatus(game.id, evaluations.loading ? "Not started" : cardStatus(evaluations, game.id))}
              labelOf={(team) => labelFor(labels, team)}
              team={overview.team}
            />
          )}
        />
      )}
    </section>
  );
}
