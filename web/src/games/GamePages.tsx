import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { LoadingPlaceholder } from "../LoadingPlaceholder";
import { getMyTeam, isNothingSaved, listLibraryGames, type LibraryQuery } from "../api/client";
import { useApi } from "../api/useApi";
import { cloud9In } from "../teams/cloud9";
import { GameCard } from "./GameCard";
import { FilterChoices, GameFilterPanel, GameOrderChoices, TeamDisclosure } from "./TeamGames";
import { gameCount, teamFromKey, teamKey } from "./teamLabels";
import "./my-team.css";

interface GamePageProps {
  sampleDataLoaded: boolean;
  canAddGames?: boolean;
}

const defaultFilters = { order: "newest" } satisfies Partial<LibraryQuery>;
type LibraryFilters = Omit<LibraryQuery, "source" | "search">;
const evaluations = [
  ["", "All"], ["Not started", "Not started"], ["In progress", "In progress"], ["Done", "Done"],
] as const;

function AddGameTile() {
  return (
    <li>
      <Link to="add" className="add-game-link">
        <span className="add-game-icon" aria-hidden="true">+</span>
        <span className="font-display text-[22px] font-semibold tracking-[.08em] uppercase">
          Add a game
        </span>
        <span className="text-[13px] text-muted">From a file or folder on this computer</span>
      </Link>
    </li>
  );
}

function GameList({ coachTeamId, source, canAddGames }: {
  coachTeamId: string | null;
  source: LibraryQuery["source"];
  canAddGames?: boolean;
}) {
  const [search, setSearch] = useState("");
  // The search the service was asked for. It follows the box once typing pauses.
  const [searched, setSearched] = useState("");
  const [filters, setFilters] = useState<LibraryFilters>(defaultFilters);
  const searchInput = useRef<HTMLInputElement>(null);
  const load = useCallback((signal: AbortSignal) => (
    listLibraryGames({ source, search: searched, ...filters }, signal)
  ), [source, searched, filters]);
  const { data, loading, error } = useApi(load);
  const [library, setLibrary] = useState(data);

  useEffect(() => {
    if (search === searched) return;
    const timer = window.setTimeout(() => setSearched(search), 250);
    return () => window.clearTimeout(timer);
  }, [search, searched]);

  // While the coach types, an answer to an earlier search is already out of date.
  const waiting = loading || search !== searched;
  // The last answer stays on screen until the next one is in, so the cards don't flash on every change.
  if (!waiting && data && data !== library) setLibrary(data);
  const problem = waiting ? null : error;
  const shown = problem ? null : library;
  const homeId = cloud9In(shown?.teams ?? [])?.id ?? coachTeamId;
  const teamChosen = filters.team_id != null || filters.team_name != null;
  const activeFilters = [
    teamChosen, filters.map_name, filters.evaluation, filters.order === "oldest",
  ].filter(Boolean).length;
  const hasGames = Boolean(library?.total_games);
  const empty = shown?.total_games === 0 && shown.unreadable_games === 0;
  const noMatch = hasGames && !waiting && shown?.matching_games === 0;

  function reset() {
    setFilters(defaultFilters);
  }

  function clear() {
    reset();
    setSearch("");
    setSearched("");
    searchInput.current?.focus();
  }

  return (
    <>
      {library && library.unreadable_games > 0 && (
        <details className="mt-3 text-muted">
          <summary className="w-fit cursor-pointer">
            {gameCount(library.unreadable_games)} couldn't be read
          </summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 [overflow-wrap:anywhere]">
            {library.unreadable.map(({ id, reason }, index) => (
              <li key={index}>{id && `Game ${id} - `}{reason}</li>
            ))}
          </ul>
        </details>
      )}
      {library && hasGames && (
        <div className="library-tools">
          <div className="library-status">
            <p className="library-count text-muted" role="status">
              {waiting ? "Loading games…" : shown && (shown.matching_games === shown.total_games
                ? gameCount(shown.total_games)
                : `${shown.matching_games} of ${gameCount(shown.total_games)}`)}
            </p>
            {/* With no match, the message below has this button, as in the prototype. */}
            {(search !== "" || activeFilters > 0) && !noMatch && (
              <button type="button" className="library-clear" onClick={clear}>Clear search and filters</button>
            )}
          </div>
          <label className="library-search">
            Search games
            <input
              ref={searchInput}
              type="search"
              placeholder="Search teams, maps or tournaments"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <TeamDisclosure
            label="Sort and filter"
            className="my-team-filters"
            active={activeFilters > 0}
            badge={activeFilters}
          >
            {(close) => (
              <GameFilterPanel
                teamLabel="Team"
                allTeamsLabel="All teams"
                teams={library.teams}
                selectedTeam={teamChosen
                  ? teamKey({ id: filters.team_id ?? "", name: filters.team_name })
                  : undefined}
                onTeam={(key) => {
                  const chosen = teamFromKey(key);
                  setFilters({ ...filters, team_id: chosen.id, team_name: chosen.name });
                }}
                totalGames={library.total_games}
                maps={library.maps}
                map={filters.map_name ?? undefined}
                onMap={(map_name) => setFilters({ ...filters, map_name })}
                reset={reset}
                close={close}
              >
                <FilterChoices
                  label="Evaluation" choices={evaluations} selected={filters.evaluation ?? ""}
                  onSelect={(evaluation) => setFilters({ ...filters, evaluation: evaluation || undefined })}
                />
                <GameOrderChoices
                  selected={filters.order ?? "newest"}
                  onSelect={(order) => setFilters({ ...filters, order })}
                />
              </GameFilterPanel>
            )}
          </TeamDisclosure>
        </div>
      )}
      {!empty && (canAddGames || (waiting && !library) || problem || Boolean(shown?.matching_games)) && (
        <ul className="game-grid" aria-label="Games" role="list" aria-busy={waiting && Boolean(library)}>
          {canAddGames && <AddGameTile />}
          {waiting && !library && (
            <li className="library-loading">
              <LoadingPlaceholder variant="cards" label="Loading games" />
            </li>
          )}
          {problem && <li className="game-list-message" role="alert">{problem.message}</li>}
          {shown?.games.map(({ game, status }) => (
            <li key={game.id}><GameCard game={game} status={status} coachTeamId={homeId} /></li>
          ))}
        </ul>
      )}
      {empty && (
        <div className="my-team-empty">
          <strong className="text-ink" role="status">
            {canAddGames ? "No games on this computer yet." : "No games in the Library yet."}
          </strong>
          {canAddGames && (
            <>
              <p>Add a game from a file or folder and it will show up here.</p>
              <Link to="add" className="my-team-button library-add-button">Add a game</Link>
            </>
          )}
        </div>
      )}
      {noMatch && (
        <div className="my-team-empty">
          <p>No games match your search and filters.</p>
          <button type="button" className="my-team-button" onClick={clear}>Clear search and filters</button>
        </div>
      )}
    </>
  );
}

export function LibraryPage({ sampleDataLoaded, canAddGames }: GamePageProps) {
  const team = useApi(getMyTeam);
  const noSavedTeam = isNothingSaved(team.error);
  const source = sampleDataLoaded ? "invented" : "local";

  return (
    <div className="library-page">
      <title>Library | Team Scouter</title>
      <h1 className="page-title">Library</h1>
      {canAddGames && (
        <p className="mt-2 text-muted">Every game on this computer, in one place. Open one to review it.</p>
      )}
      {team.error && !noSavedTeam && (
        <p className="mt-2 text-muted" role="alert">Could not load your team choice.</p>
      )}
      <GameList key={source} coachTeamId={team.data?.team_id ?? null} source={source} canAddGames={canAddGames} />
    </div>
  );
}
