import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { LoadingPlaceholder } from "../LoadingPlaceholder";
import { LIBRARY_PAGE_SIZE, listLibraryGames, type LibraryQuery } from "../api/client";
import { useApi } from "../api/useApi";
import { GameCard } from "./GameCard";
import { GameCardPages } from "./MoreOnScroll";
import { FilterChoices, GameFilterPanel, GameOrderChoices, TeamDisclosure } from "./TeamGames";
import { homeTeamIn } from "../teams/cloud9";
import { Icon } from "./Icon";
import { evaluationStatusWords, gameCount, labelText, mapLabel, teamFromKey, teamKey, teamLabels } from "./teamLabels";
import "./my-team.css";

interface GamePageProps {
  sampleDataLoaded: boolean;
  canAddGames?: boolean;
}

const defaultFilters = { order: "newest" } satisfies Partial<LibraryQuery>;
type LibraryFilters = Omit<LibraryQuery, "source" | "search" | "offset" | "limit">;
type LibrarySearch = Omit<LibraryQuery, "offset" | "limit">;
const statuses = ["Not started", "In progress", "Done"] as const;
const evaluations = [["", "All"], ...statuses.map((status) => [status, evaluationStatusWords(status)] as const)] as const;

function AddGameTile() {
  return (
    <li>
      <Link to="add" className="add-game-link">
        <span className="add-game-icon"><Icon name="plus" size={20} /></span>
        <span className="add-game-word">Add a game</span>
        <span className="add-game-hint">Pick a team, a map and a year</span>
      </Link>
    </li>
  );
}

function GameList({ source, canAddGames }: {
  source: LibraryQuery["source"];
  canAddGames?: boolean;
}) {
  const [search, setSearch] = useState("");
  // The search the service was asked for. It follows the box once typing pauses.
  const [searched, setSearched] = useState("");
  const [filters, setFilters] = useState<LibraryFilters>(defaultFilters);
  const searchInput = useRef<HTMLInputElement>(null);
  // The first page of games. The answer keeps the search it was for, so later pages are of the same search.
  const load = useCallback(async (signal: AbortSignal) => {
    const query: LibrarySearch = { source, search: searched, ...filters };
    const list = await listLibraryGames({ ...query, offset: 0, limit: LIBRARY_PAGE_SIZE }, signal);
    return { query, list };
  }, [source, searched, filters]);
  const { data, loading, error } = useApi(load);
  const [answer, setAnswer] = useState(data);
  // Each answer shown starts its cards again from its first page.
  const [answers, setAnswers] = useState(0);

  useEffect(() => {
    if (search === searched) return;
    const timer = window.setTimeout(() => setSearched(search), 250);
    return () => window.clearTimeout(timer);
  }, [search, searched]);

  // While the coach types, an answer to an earlier search is already out of date.
  const waiting = loading || search !== searched;
  // The last answer stays on screen until the next one is in, so the cards don't flash on every change.
  if (!waiting && data && data !== answer) {
    setAnswer(data);
    setAnswers(answers + 1);
  }
  const library = answer?.list;
  const labels = teamLabels((library?.teams ?? []).filter((team) => team.id), library?.teams ?? []);
  // The coach's team comes first on each card and keeps its teal (D-063).
  const coachTeam = library && homeTeamIn(library.teams, null);
  const problem = waiting ? null : error;
  const shown = problem ? null : library;
  const teamChosen = filters.team_id != null || filters.team_name != null;
  const activeFilters = [
    teamChosen, filters.map_name, filters.evaluation, filters.order === "oldest",
  ].filter(Boolean).length;
  const hasGames = Boolean(library?.total_games);
  const empty = shown?.total_games === 0 && shown.unreadable_games === 0;
  const noMatch = hasGames && !waiting && shown?.matching_games === 0;

  // Each choice that is on, as a tag that takes it off again.
  const teamLabel = teamChosen && library && labels.get(teamKey({ id: filters.team_id ?? "", name: filters.team_name }));
  const tags: { label: string; remove: Partial<LibraryFilters> }[] = [];
  if (teamChosen) {
    tags.push({ label: teamLabel ? labelText(teamLabel) : filters.team_name ?? "Team", remove: { team_id: undefined, team_name: undefined } });
  }
  if (filters.map_name) tags.push({ label: mapLabel(filters.map_name), remove: { map_name: undefined } });
  if (filters.evaluation) tags.push({ label: evaluationStatusWords(filters.evaluation), remove: { evaluation: undefined } });
  if (filters.order === "oldest") tags.push({ label: "Oldest first", remove: { order: "newest" } });

  /** The tag goes away with its choice, so the focus moves to the search box beside it. */
  function removeTag(remove: Partial<LibraryFilters>) {
    setFilters({ ...filters, ...remove });
    searchInput.current?.focus();
  }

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
        <details className="library-unreadable">
          <summary>
            {gameCount(library.unreadable_games)} couldn't be read
          </summary>
          <ul>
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
            {tags.length > 0 && (
              <ul className="my-team-tags" aria-label="Active filters" role="list">
                {tags.map((tag) => (
                  <li key={tag.label}>
                    <button type="button" aria-label={`Remove ${tag.label}`} onClick={() => removeTag(tag.remove)}>
                      <span>{tag.label}</span>
                      <Icon name="close" size={12} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {/* With no match, the message below has this button, as in the prototype. */}
            {(search !== "" || activeFilters > 0) && !noMatch && (
              <button type="button" className="text-link library-clear" onClick={clear}>Clear search and filters</button>
            )}
          </div>
          <label className="library-search">
            <Icon name="search" />
            <input
              ref={searchInput}
              type="search"
              aria-label="Search games"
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
                labels={labels}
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
      {answer && shown && shown.matching_games > 0 ? (
        <GameCardPages
          key={answers}
          first={shown}
          loadPage={(offset, signal) => (
            listLibraryGames({ ...answer.query, offset, limit: LIBRARY_PAGE_SIZE }, signal)
          )}
          pageSize={LIBRARY_PAGE_SIZE}
          filtered={shown.matching_games !== shown.total_games}
          className="game-grid"
          lead={canAddGames && <AddGameTile />}
          busy={waiting}
          paused={waiting}
          card={({ game, status }) => <GameCard game={game} status={status} coachTeam={coachTeam} />}
        />
      ) : !empty && (canAddGames || (waiting && !library) || problem) && (
        <ul className="game-grid" aria-label="Games" role="list" aria-busy={waiting && Boolean(library)}>
          {canAddGames && <AddGameTile />}
          {waiting && !library && (
            <li className="library-loading">
              <LoadingPlaceholder variant="cards" label="Loading games" />
            </li>
          )}
          {problem && <li className="game-list-message" role="alert">{problem.message}</li>}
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
  const source = sampleDataLoaded ? "invented" : "local";

  return (
    <div className="library-page">
      <title>Library | Team Scouter</title>
      <h1 className="page-title">Library</h1>
      <GameList key={source} source={source} canAddGames={canAddGames} />
    </div>
  );
}
