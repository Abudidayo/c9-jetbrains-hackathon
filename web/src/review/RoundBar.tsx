import type { CSSProperties } from "react";
import type { components } from "../api/schema";
import { roundDuration, timeLabel as shortTimeLabel } from "./roundClock";
import { RoundChoices } from "./RoundChoices";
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
  /** The Economy view leaves the round's winner out, so a buy does not read as the cause of the result. */
  showResult?: boolean;
  selectRound: (number: number) => void;
  seek: (seconds: number) => void;
}

export function RoundBar({ detail, colours, round, seconds, showResult = true, selectRound, seek }: RoundBarProps) {
  const { game } = detail;
  const duration = roundDuration(round?.started_at, round?.ended_at);
  const winner = game.teams.find((team) => team.id === round?.winner_team_id);

  return (
    <section className="review-round-bar" aria-label="Round selection">
      <ul className="review-legend" aria-label="Team colours">
        {game.teams.map((team) => (
          <li key={team.id}>
            <TeamName team={team} colours={colours} />
          </li>
        ))}
      </ul>
      <RoundChoices detail={detail} colours={colours} selected={round?.number} showScore={showResult}
        selectRound={selectRound} />
      {round && (
        <>
          <p className="review-clock-lead">
            <b>Round {round.number}</b>
            {duration !== null
              ? <span><output htmlFor="review-time">{shortTimeLabel(seconds)}</output> / {shortTimeLabel(duration)}</span>
              : <span title={round.missing.started_at ?? round.missing.ended_at}>Round time unavailable</span>}
          </p>
          <div className="review-clock">
            {/* Keep one-second keyboard steps. The last tick seeks to the exact recorded end. */}
            {duration !== null && (
              <input id="review-time" type="range" aria-label="Time in round"
                aria-valuetext={timeLabel(seconds)} min={0} max={Math.ceil(duration)} value={Math.ceil(seconds)}
                style={{ "--progress": `${duration > 0 ? Math.min(seconds / duration, 1) * 100 : 0}%` } as CSSProperties}
                onChange={(event) => seek(Math.min(event.currentTarget.valueAsNumber, duration))} />
            )}
          </div>
          {showResult && (
            <p className="review-round-result" data-team={winner && colours.get(winner.id)}
              title={winner ? undefined : round.missing.winner_team_id}>
              {winner ? `${winner.name?.trim() || "Team unknown"} won` : "Winner unknown"}
            </p>
          )}
        </>
      )}
    </section>
  );
}
