import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { PageTitle } from "../PageTitle";
import { usePageTop } from "../usePageTop";
import { Link, useLocation, useNavigationType } from "react-router-dom";
import { LoadingPlaceholder } from "../LoadingPlaceholder";
import { ViewBoundary } from "../ViewBoundary";
import { isHosted, LIBRARY_PAGE_SIZE, listLibraryGames, type LibraryQuery } from "../api/client";
import { SessionContext } from "../auth/session";
import { GameCard } from "./GameCard";
import { GameCardPages, GameListError } from "./MoreOnScroll";
import { FilterChoices, GameFilterPanel, GameOrderChoices, TeamDisclosure } from "./TeamGames";
import { homeTeamIn } from "../teams/cloud9";
import { useTeamChoice } from "../teams/teamChoice";
import { mapInAddress, teamAddressName, teamInAddress, useGameListAddress } from "./gameListAddress";
import { useRetryableApi } from "./useRetryableApi";
import { useLeaveNotice } from "../share/roomNotice";
import { useSharedGames } from "../share/sharedGames";
import { Icon } from "./Icon";
import { evaluationStatusWords, gameCount, mapLabel, teamFromKey, teamKey, teamLabels } from "./teamLabels";
import "./my-team.css";

interface GamePageProps {
  sampleDataLoaded: boolean;
  canAddGames?: boolean;
}

const clearFilters = { team: undefined, map: undefined, evaluation: undefined, order: undefined };
type LibrarySearch = Omit<LibraryQuery, "offset" | "limit">;
type LibraryList = Awaited<ReturnType<typeof listLibraryGames>>;
type LibraryStatuses = Parameters<typeof listLibraryGames>[2];
type LibraryAnswer = {
  query: LibrarySearch; statuses: LibraryStatuses; team?: string; list: LibraryList; person: string | null;
};
const statuses = ["Not started", "In progress", "Done"] as const;
const evaluations = [["", "All"], ...statuses.map((status) => [status, evaluationStatusWords(status)] as const)] as const;

function AddGameTile() {
  return (
    <li>
      <Link to="add" className="add-game-link">
        <span className="add-game-icon"><Icon name="plus" size={20} /></span>
        <span className="add-game-word">Add a game</span>
      </Link>
    </li>
  );
}

/** The same value while it reads the same, so a list asked for with it isn't asked for again. */
function useSame<T>(value: T): T {
  const key = JSON.stringify(value) as string | undefined;
  return useMemo(() => (key === undefined ? undefined : JSON.parse(key)) as T, [key]);
}

const labelsOf = (teams: LibraryList["teams"]) => teamLabels(teams.filter((team) => team.id), teams);

/** The key of the team the address asks for, when it is one of these teams. */
function teamKeyInAddress(address: URLSearchParams, teams: LibraryList["teams"]) {
  const chosen = teamInAddress(address.get("team"), teams, labelsOf(teams));
  return chosen && teamKey(chosen);
}

function GameList({ source, canAddGames }: {
  source: LibraryQuery["source"];
  canAddGames?: boolean;
}) {
  const { address, update } = useGameListAddress();
  const { key: locationKey } = useLocation();
  const navigation = useNavigationType();
  const initialSearch = address.get("search") ?? "";
  const [draft, setDraft] = useState({ entry: locationKey, value: initialSearch });
  const search = draft.value;
  // The address updates in a transition. Keep keystrokes in the box immediately and take the address's search on
  // Back or when the coach opens Library from the header.
  if (navigation !== "REPLACE" && draft.entry !== locationKey) {
    setDraft({ entry: locationKey, value: initialSearch });
  }
  // The search the service was asked for. It follows the box once typing pauses.
  const [searched, setSearched] = useState(initialSearch);
  const searchInput = useRef<HTMLInputElement>(null);
  const savedTeam = useTeamChoice();
  const person = useContext(SessionContext)?.coach?.email ?? null;
  // Someone else can change a shared game's evaluation while the Library is open, so its cards follow it.
  const sharing = useSharedGames();
  const { shared, mine, statuses: roomStatuses, changes } = sharing;
  const hosted = isHosted();
  const [answer, setAnswer] = useState<LibraryAnswer | null>(null);
  // Each answer shown starts its cards again from its first page.
  const [answers, setAnswers] = useState(0);
  const [unfiltered, setUnfiltered] = useState(false);
  // The last person's games are in their answer, so it never shows once someone else is here.
  const library = answer && (answer.person === null || answer.person === person) ? answer.list : undefined;
  const teams = library?.teams ?? [];
  const labels = labelsOf(teams);
  const chosenKey = teamKeyInAddress(address, teams);
  const map = mapInAddress(address.get("map"), library?.maps ?? []);
  const evaluation = statuses.find((status) => status === address.get("evaluation"));
  const order = address.get("order") === "oldest" ? "oldest" : "newest";
  // On the hosted site the service lists the games shared with the coach with the rest. Their statuses only count for
  // the evaluation filter, so only then is the list asked for again when one changes, once each is read.
  const filtering = evaluation !== undefined;
  const sharedGames = useSame(hosted && shared.length ? shared.map((room) => ({
    room: room.id, game_id: room.game_id, status: filtering ? roomStatuses[room.id] ?? null : null,
  })) : undefined);
  const mineStatuses = useSame(hosted && filtering && mine.length
    ? Object.fromEntries(mine.map((room) => [room.game_id, roomStatuses[room.id] ?? null]))
    : undefined);
  const waitingForShared = hosted && (!sharing.settled
    || (filtering && [...shared, ...mine].some((room) => !(room.id in roomStatuses))));

  // The answer keeps its query so later pages ask for the same games. It also has the full list of team and map choices,
  // so a saved address can be checked against the current Library.
  const load = useCallback(async (signal: AbortSignal) => {
    if (waitingForShared) return null;
    const { id, name } = teamFromKey(chosenKey);
    const query: LibrarySearch = {
      source, search: searched, team_id: id, team_name: name, map_name: map, evaluation, order, shared: sharedGames,
    };
    const list = await listLibraryGames({ ...query, offset: 0, limit: LIBRARY_PAGE_SIZE }, signal, mineStatuses);
    // On the coach's own service someone invited sees only their shared games, so the list follows them (`changes`).
    return { query, statuses: mineStatuses, team: chosenKey, list, person, changes };
  }, [source, searched, chosenKey, map, evaluation, order, sharedGames, mineStatuses, waitingForShared, person, changes]);
  const { data, loading, error, retry } = useRetryableApi(load);

  useEffect(() => {
    if (search === searched) return;
    const timer = window.setTimeout(() => setSearched(search), 250);
    return () => window.clearTimeout(timer);
  }, [search, searched]);

  // The last answer stays on screen while the new one loads, so cards don't flash on every change.
  const waiting = waitingForShared || loading || search !== searched;
  if (!waiting && data && data !== answer) {
    setAnswer(data);
    setAnswers(answers + 1);
    // The first answer to a saved address comes before its team and map could be checked, so it has every game. Its
    // cards wait for the filtered answer.
    setUnfiltered(teamKeyInAddress(address, data.list.teams) !== data.team
      || mapInAddress(address.get("map"), data.list.maps) !== data.query.map_name);
  }

  const problem = waiting ? null : error;
  const shown = problem || unfiltered ? null : library;
  const activeFilters = [chosenKey, map, evaluation, order === "oldest"].filter(Boolean).length;
  // On the hosted site a game someone shared is its own card, listed with the rest. On the coach's own service the game
  // is already in the list, so its card gets their bubble.
  const sharedBy = (gameId: string) => hosted ? undefined : shared.find((room) => room.game_id === gameId)?.owner;
  const hasGames = Boolean(library?.total_games);
  const empty = !waiting && shown?.total_games === 0 && shown.unreadable_games === 0;
  const noMatch = hasGames && !waiting && shown?.matching_games === 0;

  const teamLabel = chosenKey ? address.get("team") : null;
  const tags: [label: string, key: keyof typeof clearFilters][] = [];
  if (teamLabel) tags.push([teamLabel, "team"]);
  if (map) tags.push([mapLabel(map), "map"]);
  if (evaluation) tags.push([evaluationStatusWords(evaluation), "evaluation"]);
  if (order === "oldest") tags.push(["Oldest first", "order"]);

  function changeFilters(filters: Record<string, string | undefined>) {
    update({ ...filters, search });
  }

  function removeTag(key: keyof typeof clearFilters) {
    changeFilters({ [key]: undefined });
    searchInput.current?.focus();
  }

  function clear() {
    update({ ...clearFilters, search: undefined });
    setDraft({ ...draft, value: "" });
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
                {tags.map(([label, key]) => (
                  <li key={key}>
                    <button type="button" aria-label={`Remove ${label}`} onClick={() => removeTag(key)}>
                      <span>{label}</span>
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
          <label className="library-search field">
            <Icon name="search" />
            <input
              ref={searchInput}
              type="search"
              aria-label="Search games"
              placeholder="Search teams, maps or tournaments"
              value={search}
              onChange={(event) => {
                const value = event.target.value;
                setDraft({ ...draft, value });
                update({ search: value });
              }}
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
                selectedTeam={chosenKey}
                onTeam={(key) => changeFilters({ team: teamAddressName(labels, key) })}
                totalGames={library.total_games}
                maps={library.maps}
                map={map}
                onMap={(name) => changeFilters({ map: name })}
                reset={() => changeFilters(clearFilters)}
                close={close}
              >
                <FilterChoices
                  label="Evaluation" choices={evaluations} selected={evaluation ?? ""}
                  onSelect={(status) => changeFilters({ evaluation: status || undefined })}
                />
                <GameOrderChoices
                  selected={order}
                  onSelect={(next) => changeFilters({ order: next === "oldest" ? next : undefined })}
                />
              </GameFilterPanel>
            )}
          </TeamDisclosure>
        </div>
      )}
      {/* Above the cards, where it is seen with few games or many. */}
      {hosted && sharing.failed && <GameListError message="Shared games could not be loaded." onRetry={sharing.retry} />}
      {answer && shown && shown.matching_games > 0 ? (
        <GameCardPages
          key={answers}
          first={shown}
          loadPage={(offset, signal) => (
            listLibraryGames({ ...answer.query, offset, limit: LIBRARY_PAGE_SIZE }, signal, answer.statuses)
          )}
          pageSize={LIBRARY_PAGE_SIZE}
          filtered={shown.matching_games !== shown.total_games}
          className="game-grid"
          lead={canAddGames && <AddGameTile />}
          busy={waiting}
          paused={waiting}
          // Back finds the same cards after a shared game's status changed.
          query={JSON.stringify({ ...answer.query, shared: answer.query.shared?.map(({ room }) => room) })}
          readyToRestore={!savedTeam.loading}
          card={({ game, status, room: roomId }) => {
            // The coach's team comes first and keeps its teal (D-063). Who that is depends on who played (D-041).
            const coachTeam = homeTeamIn(game.teams, savedTeam.data?.team_id);
            if (roomId) {
              // A game someone else shared, on the hosted site: its own card, opening in their copy.
              const room = shared.find(({ id }) => id === roomId);
              const to = room && `/library/games/${encodeURIComponent(room.game_id)}?room=${encodeURIComponent(room.id)}`;
              return room && (
                <GameCard game={game} status={sharing.sharedStatus(room)} coachTeam={coachTeam} sharedBy={room.owner} to={to} />
              );
            }
            return (
              <GameCard game={game} status={sharing.ownStatus(game.id, status)} coachTeam={coachTeam} sharedBy={sharedBy(game.id)} />
            );
          }}
        />
      ) : !empty && (canAddGames || (waiting && !shown) || problem) && (
        <ul className="game-grid" aria-label="Games" role="list" aria-busy={waiting && Boolean(library)}>
          {canAddGames && <AddGameTile />}
          {waiting && !shown && (
            <li className="library-loading">
              <LoadingPlaceholder variant="cards" label="Loading games" />
            </li>
          )}
        </ul>
      )}
      {problem && <GameListError message={problem.message} onRetry={retry} />}
      {empty && (
        <div className="my-team-empty">
          <strong className="text-ink" role="status">
            {canAddGames ? "No games on this computer yet." : "No games in the Library yet."}
          </strong>
          {canAddGames && (
            <>
              <Link to="add" className="my-team-button button-quiet library-add-button">Add a game</Link>
            </>
          )}
        </div>
      )}
      {noMatch && (
        <div className="my-team-empty">
          <p>No games match your search and filters.</p>
          <button type="button" className="my-team-button button-quiet" onClick={clear}>Clear search and filters</button>
        </div>
      )}
    </>
  );
}

export function LibraryPage({ sampleDataLoaded, canAddGames }: GamePageProps) {
  usePageTop();
  const source = sampleDataLoaded ? "invented" : "local";
  const notice = useLeaveNotice();

  return (
    <div className="library-page">
      <PageTitle>Library</PageTitle>
      <h1 className="page-title">Library</h1>
      {notice && <p className="library-notice" role="status">{notice}</p>}
      <ViewBoundary key={source}><GameList source={source} canAddGames={canAddGames} /></ViewBoundary>
    </div>
  );
}
