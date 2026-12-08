import type { components } from "../api/schema";
import { TeamName } from "./TeamName";

type GameDetail = components["schemas"]["GameDetail"];
type Round = components["schemas"]["Round"];

function timeLabel(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

interface RoundBarProps {
  detail: GameDetail;
  blueTeamId?: string;
  round?: Round;
  seconds: number;
  selectRound: (number: number) => void;
  seek: (seconds: number) => void;
}

export function RoundBar({ detail, blueTeamId, round, seconds, selectRound, seek }: RoundBarProps) {
  const { game, rounds } = detail;
  function teamColour(teamId?: string) {
    if (!teamId || !blueTeamId) return undefined;
    return teamId === blueTeamId ? "coach" : "opponent";
  }

  const duration = round?.started_at && round.ended_at
    ? Math.floor((Date.parse(round.ended_at) - Date.parse(round.started_at)) / 1000)
    : null;

  return (
    <section className="review-round-bar" aria-label="Round selection">
      <div className="review-round-row">
        <ul className="review-legend" aria-label="Team colours">
          {game.teams.map((team) => (
            <li key={team.id} data-team={teamColour(team.id)}>
              <TeamName team={team} />
            </li>
          ))}
        </ul>
        {rounds?.length ? (
          <fieldset className="review-rounds">
            <legend className="sr-only">Choose a round</legend>
            {rounds.map((item, index) => {
              const winner = game.teams.find((team) => team.id === item.winner_team_id);
              const label = `Round ${item.number}, ${winner?.name ?? "winner unknown"}`;
              const afterHalf = index > 0 && item.number > 12 && rounds[index - 1].number <= 12;
              return (
                <label key={item.number} className="review-round" title={label}
                  data-after-half={afterHalf || undefined}
                  data-team={teamColour(winner?.id)}>
                  <input type="radio" name="review-round" aria-label={label}
                    checked={round?.number === item.number} onChange={() => selectRound(item.number)} />
                  <span>{item.number}</span>
                </label>
              );
            })}
          </fieldset>
        ) : <p>{detail.missing.rounds ?? "No rounds recorded."}</p>}
      </div>
      {round && (
        <div className="review-clock">
          <b>Round {round.number}</b>
          {duration !== null && Number.isFinite(duration) && duration >= 0 ? (
            <>
              <output htmlFor="review-time">{timeLabel(seconds)}</output>
              <input id="review-time" type="range" aria-label="Time in round"
                aria-valuetext={timeLabel(seconds)} min={0} max={duration} value={seconds}
                onChange={(event) => seek(event.currentTarget.valueAsNumber)} />
              <span>{timeLabel(duration)}</span>
            </>
          ) : <span title={round.missing.started_at ?? round.missing.ended_at}>Round time unavailable</span>}
        </div>
      )}
    </section>
  );
}
