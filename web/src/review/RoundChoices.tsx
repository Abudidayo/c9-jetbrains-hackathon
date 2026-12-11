import { useId, type CSSProperties } from "react";
import type { components } from "../api/schema";
import { roundHalves, scoreAfter } from "./roundHalves";
import type { TeamColours } from "./useCoachTeam";

type GameDetail = components["schemas"]["GameDetail"];
type Round = components["schemas"]["Round"];

/** Rounds picked for the Heatmap. Only rounds the team shown played on the side shown can be picked. */
export interface RoundPicks {
  picked: number[];
  canPick: (round: Round) => boolean;
  /** Why a round cannot be picked, in a few words, or null when it can. */
  whyNot: (round: Round) => string | null;
  togglePick: (roundNumber: number) => void;
}

interface RoundChoicesProps {
  detail: GameDetail;
  colours: TeamColours;
  selected?: number;
  /** The score after the chosen round. Off where the round's result is kept out of view. */
  showScore: boolean;
  selectRound: (number: number) => void;
  /** Picking rounds for the Heatmap: each round is a check box instead of a choice of one. */
  pick?: RoundPicks;
}

export function RoundChoices({ detail, colours, selected, showScore, selectRound, pick }: RoundChoicesProps) {
  const { game, rounds } = detail;
  const id = useId();
  const coachTeam = game.teams.find((team) => colours.get(team.id) === "coach");
  const [first, second] = game.teams;
  const score = selected !== undefined && rounds && first && second ? scoreAfter(rounds, selected, [first, second]) : null;

  return (
    <>
      {rounds?.length ? (
        <fieldset className="review-rounds">
          <legend className="sr-only">{pick ? "Pick rounds for the heat map" : "Choose a round"}</legend>
          {roundHalves(rounds, coachTeam).map((half, index) => (
            <div key={half.key} role="group" aria-labelledby={`${id}-${index}`} className="review-half"
              style={{ "--rounds": half.rounds.length } as CSSProperties}>
              <span id={`${id}-${index}`} className="review-half-label">{half.label}</span>
              <div className="review-half-rounds">
                {half.rounds.map((item) => {
                  const winner = game.teams.find((team) => team.id === item.winner_team_id);
                  const label = `Round ${item.number}, ${winner?.name ?? "winner unknown"}`;
                  if (pick) {
                    const allowed = pick.canPick(item);
                    const why = allowed ? label : `Round ${item.number}: ${pick.whyNot(item) ?? "not on the side shown"}`;
                    return (
                      <label key={item.number} className="review-round review-pick" title={why}
                        data-team={winner && colours.get(winner.id)} data-blocked={!allowed || undefined}>
                        <input type="checkbox" aria-label={why} disabled={!allowed}
                          checked={allowed && pick.picked.includes(item.number)} onChange={() => pick.togglePick(item.number)} />
                        <span>{item.number}</span>
                      </label>
                    );
                  }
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
