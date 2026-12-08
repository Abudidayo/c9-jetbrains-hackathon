import { Link } from "react-router-dom";
import { listGames } from "../api/client";
import { useApi } from "../api/useApi";
import { GameCard } from "./GameCard";
import { useCoachGames, type EvaluationStatus } from "./useCoachGames";

interface GameListProps {
  library: boolean;
  coachTeamId: string | null;
  statusForGame: (gameId: string) => EvaluationStatus;
}

function GameList({ library, coachTeamId, statusForGame }: GameListProps) {
  const { data, loading, error } = useApi(listGames);
  const games = library ? data : data?.filter((game) => game.teams.some((team) => team.id === coachTeamId));

  return (
    <ul className="game-grid" aria-label="Games" role="list">
      {library && (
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
      {games?.length === 0 && (
        <li className="game-list-message" role="status">
          {library ? "Your library is empty." : "No games for your team yet."}
        </li>
      )}
      {games?.map((game) => (
        <li key={game.id}>
          <GameCard game={game} status={statusForGame(game.id)} coachTeamId={coachTeamId} />
        </li>
      ))}
    </ul>
  );
}

function GamesPage({ library }: { library: boolean }) {
  const { coachTeamId, statusForGame } = useCoachGames();
  const title = library ? "Library" : "My team";

  return (
    <>
      <title>{`${title} | Team Scouter`}</title>
      <h1 className="page-title">{title}</h1>
      {library && <p className="mt-2 text-muted">Every game you have added. Open one to review it, or add a new one.</p>}
      {library || coachTeamId ? (
        <GameList library={library} coachTeamId={coachTeamId} statusForGame={statusForGame} />
      ) : <p className="mt-2 text-muted">No team chosen yet.</p>}
    </>
  );
}

export function LibraryPage() {
  return <GamesPage library />;
}

export function MyTeamPage() {
  return <GamesPage library={false} />;
}
