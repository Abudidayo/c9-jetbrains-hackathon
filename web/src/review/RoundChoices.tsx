import { useId, type CSSProperties } from "react";
import type { components } from "../api/schema";
import { roundHalves, scoreAfter } from "./roundHalves";
import type { TeamColours } from "./useCoachTeam";

type GameDetail = components["schemas"]["GameDetail"];

interface RoundChoicesProps {
  detail: GameDetail;
  colours: TeamColours;
  selected?: number;
  /** The score after the chosen round. Off where the round's result is kept out of view. */
  showScore: boolean;
  selectRound: (number: number) => void;
}

export function RoundChoices({ detail, colours, selected, showScore, selectRound }: RoundChoicesProps) {
  const { game, rounds } = detail;
  const id = useId();
  const coachTeam = game.teams.find((team) => colours.get(team.id) === "coach");
  const [first, second] = game.teams;
  const score = selected !== undefined && rounds && first && second ? scoreAfter(rounds, selected, [first, second]) : null;

  return (
    <>
      {rounds?.length ? (
        <fieldset className="review-rounds">
          <legend className="sr-only">Choose a round</legend>
          {roundHalves(rounds, coachTeam).map((half, index) => (
            <div key={half.key} role="group" aria-labelledby={`${id}-${index}`} className="review-half"
              style={{ "--rounds": half.rounds.length } as CSSProperties}>
              <span id={`${id}-${index}`} className="review-half-label">{half.label}</span>
              <div className="review-half-rounds">
                {half.rounds.map((item) => {
                  const winner = game.teams.find((team) => team.id === item.winner_team_id);
                  const label = `Round ${item.number}, ${winner?.name ?? "winner unknown"}`;
                  return (
                    <label key={item.number} className="review-round" title={label}
                      data-team={winner && colours.get(winner.id)}>
                      <input type="radio" name="review-round" aria-label={label}
                        checked={selected === item.number} onChange={() => selectRound(item.number)} />
                      <span>{item.number}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          ))}
        </fieldset>
      ) : <p className="review-rounds-missing">{detail.missing.rounds ?? "No rounds recorded."}</p>}
      {selected !== undefined && showScore ? (
        <p className="review-round-score">
          {score ? (
            <>
              <b aria-hidden="true">{score[0]} - {score[1]}</b>
              <span className="sr-only">
                {`${first?.name?.trim() || "Team unknown"} ${score[0]}, ${second?.name?.trim() || "Team unknown"} ${score[1]}`}
              </span>
            </>
          ) : <b title="The winner of an earlier round is unknown">? - ?</b>}{" "}
          <span>after round {selected}</span>
        </p>
      ) : <span aria-hidden="true" />}
    </>
  );
}
