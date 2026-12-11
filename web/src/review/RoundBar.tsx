import type { components } from "../api/schema";
import { roundDuration } from "./roundClock";
import { TeamName } from "./TeamName";
import type { TeamColours } from "./useCoachTeam";

type GameDetail = components["schemas"]["GameDetail"];
type Round = components["schemas"]["Round"];

function timeLabel(seconds: number) {
  const whole = Math.floor(seconds);
  const fraction = String(seconds).split(".")[1];
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}${fraction ? "." + fraction : ""}`;
}

interface RoundBarProps {
  detail: GameDetail;
  colours: TeamColours;
  round?: Round;
  seconds: number;
  selectRound: (number: number) => void;
  seek: (seconds: number) => void;
}

export function RoundBar({ detail, colours, round, seconds, selectRound, seek }: RoundBarProps) {
  const { game, rounds } = detail;

  const duration = roundDuration(round?.started_at, round?.ended_at);

  return (
    <section className="review-round-bar" aria-label="Round selection">
      <div className="review-round-row">
        <ul className="review-legend" aria-label="Team colours">
          {game.teams.map((team) => (
            <li key={team.id}>
              <TeamName team={team} colours={colours} />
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
                  data-team={winner && colours.get(winner.id)}>
                  <input type="radio" name="review-round" aria-label={label}
                    checked={round?.number === item.number} onChange={() => selectRound(item.number)} />
                  <span>{item.number}</span>
                </label>
              );
            })}
          </fieldset>
        ) : <p>{detail.missing.rounds ?? "No rounds recorded."}</p>}
      </div>
      {!!rounds?.length && detail.missing.rounds && (
        <p className="text-muted">Problem with the saved copy: {detail.missing.rounds}</p>
      )}
      {round && (
        <div className="review-clock">
          <b>Round {round.number}</b>
          {duration !== null ? (
            <>
              <output htmlFor="review-time">{timeLabel(seconds)}</output>
              {/* Keep one-second keyboard steps. The last tick seeks to the exact recorded end. */}
              <input id="review-time" type="range" aria-label="Time in round"
                aria-valuetext={timeLabel(seconds)} min={0} max={Math.ceil(duration)} value={Math.ceil(seconds)}
                onChange={(event) => seek(Math.min(event.currentTarget.valueAsNumber, duration))} />
              <span>{timeLabel(duration)}</span>
            </>
          ) : <span title={round.missing.started_at ?? round.missing.ended_at}>Round time unavailable</span>}
        </div>
      )}
    </section>
  );
}
