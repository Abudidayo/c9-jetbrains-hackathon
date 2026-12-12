import { Link } from "react-router-dom";
import { getMyTeam, isNothingSaved, listEvaluationStatuses, listGames } from "../api/client";
import { useApi } from "../api/useApi";
import { GameCard } from "./GameCard";

interface GamePageProps {
  sampleDataLoaded: boolean;
  canAddGames?: boolean;
}

interface GameListProps extends GamePageProps {
  coachTeamId: string | null;
}

function GameList({ coachTeamId, sampleDataLoaded, canAddGames }: GameListProps) {
  const { data, loading: loadingGames, error } = useApi(listGames);
  const evaluations = useApi(listEvaluationStatuses);
  const source = sampleDataLoaded ? "invented" : "local";
  const games = data?.games.filter((game) => game.source === source);
  const unreadable = data?.unreadable ?? [];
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
        {canAddGames && (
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
            Your library is empty.
          </li>
        )}
        {!loading && games?.map((game) => (
          <li key={game.id}>
            <GameCard
              game={game}
              status={evaluations.error ? null : (evaluations.data?.[game.id] ?? "Not started")}
              coachTeamId={coachTeamId}
            />
          </li>
        ))}
      </ul>
    </>
  );
}

export function LibraryPage({ sampleDataLoaded, canAddGames }: GamePageProps) {
  const team = useApi(getMyTeam);
  const noSavedTeam = isNothingSaved(team.error);

  return (
    <>
      <title>Library | Team Scouter</title>
      <h1 className="page-title">Library</h1>
      {canAddGames && (
        <p className="mt-2 text-muted">Every game you have added. Open one to review it, or add a new one.</p>
      )}
      {team.error && !noSavedTeam && (
        <p className="mt-2 text-muted" role="alert">Could not load your team choice.</p>
      )}
      <GameList coachTeamId={team.data?.team_id ?? null} sampleDataLoaded={sampleDataLoaded} canAddGames={canAddGames} />
    </>
  );
}
