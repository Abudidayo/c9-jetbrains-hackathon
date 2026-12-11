import { Link } from "react-router-dom";
import { ApiError, getMyTeam, listEvaluationStatuses, listGames } from "../api/client";
import { useApi } from "../api/useApi";
import { GameCard } from "./GameCard";

type EvaluationStatuses = Awaited<ReturnType<typeof listEvaluationStatuses>>;

interface GamePageProps {
  sampleDataLoaded: boolean;
  hosted?: boolean;
}

interface GameListProps extends GamePageProps {
  library: boolean;
  coachTeamId: string | null;
}

// A game with no saved evaluation is Not started. One whose saved evaluation can't be read has no status to show.
function cardStatus({ data, error }: { data?: EvaluationStatuses | null; error?: unknown }, gameId: string) {
  if (error || !data) return null;
  const status = data[gameId];
  return status === undefined ? "Not started" : status;
}

function GameList({ library, coachTeamId, sampleDataLoaded, hosted }: GameListProps) {
  const { data, loading: loadingGames, error } = useApi(listGames);
  const evaluations = useApi(listEvaluationStatuses);
  const source = sampleDataLoaded ? "invented" : "local";
  const games = data?.games.filter((game) => (
    game.source === source && (library || game.teams.some((team) => team.id === coachTeamId))
  ));
  const unreadable = library ? (data?.unreadable ?? []) : [];
  const loading = loadingGames || (Boolean(games?.length) && evaluations.loading);

  return (
    <>
      {unreadable.length > 0 && (
        <details className="mt-3 text-muted">
          <summary className="w-fit cursor-pointer">
            {unreadable.length} {unreadable.length === 1 ? "game" : "games"} couldn't be read
          </summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 [overflow-wrap:anywhere]">
            {unreadable.map(({ id, reason }, index) => (
              <li key={index}>{id && `Game ${id} - `}{reason}</li>
            ))}
          </ul>
        </details>
      )}
      <ul className="game-grid" aria-label="Games" role="list">
        {library && !hosted && (
          <li>
            <Link to="add" className="add-game-link">
              <span className="add-game-icon" aria-hidden="true">+</span>
              <span className="font-display text-[22px] font-semibold tracking-[.08em] uppercase">
                Add a game
              </span>
              <span className="text-[13px] text-muted">Pick a team, a map and a year</span>
            </Link>
          </li>
        )}
        {loading && (
          <>
            <li className="game-skeleton"><span className="sr-only" role="status">Loading games</span></li>
            <li className="game-skeleton" aria-hidden="true" />
            <li className="game-skeleton" aria-hidden="true" />
          </>
        )}
        {error && <li className="game-list-message" role="alert">{error.message}</li>}
        {games?.length === 0 && unreadable.length === 0 && (
          <li className="game-list-message" role="status">
            {library ? "Your library is empty." : "No games for your team yet."}
          </li>
        )}
        {!loading && games?.map((game) => (
          <li key={game.id}>
            <GameCard
              game={game}
              status={cardStatus(evaluations, game.id)}
              coachTeamId={coachTeamId}
            />
          </li>
        ))}
      </ul>
    </>
  );
}

function GamesPage({ library, sampleDataLoaded, hosted }: GamePageProps & { library: boolean }) {
  const team = useApi(getMyTeam);
  const coachTeamId = team.data?.team_id ?? null;
  const noSavedTeam = team.error instanceof ApiError && team.error.status === 404;
  const title = library ? "Library" : "My team";

  return (
    <>
      <title>{`${title} | Team Scouter`}</title>
      <h1 className="page-title">{title}</h1>
      {library && !hosted && (
        <p className="mt-2 text-muted">Every game you have added. Open one to review it, or add a new one.</p>
      )}
      {team.error && !noSavedTeam && (
        <p className="mt-2 text-muted" role="alert">Could not load your team choice.</p>
      )}
      {!library && team.loading && <p className="mt-2 text-muted" role="status">Loading your team</p>}
      {!library && noSavedTeam && <p className="mt-2 text-muted">No team chosen yet.</p>}
      {(library || coachTeamId) && (
        <GameList library={library} coachTeamId={coachTeamId} sampleDataLoaded={sampleDataLoaded} hosted={hosted} />
      )}
    </>
  );
}

export function LibraryPage(props: GamePageProps) {
  return <GamesPage {...props} library />;
}

export function MyTeamPage(props: GamePageProps) {
  return <GamesPage {...props} library={false} />;
}
