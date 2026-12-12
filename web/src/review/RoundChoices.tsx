import { memo, useEffect, useId, useRef, type CSSProperties } from "react";
import type { components } from "../api/schema";
import { roundResult } from "./roundResult";
import { roundHalves } from "./roundHalves";
import type { TeamColours } from "./useCoachTeam";

type GameDetail = components["schemas"]["GameDetail"];
type Round = components["schemas"]["Round"];
type Team = components["schemas"]["Team"];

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

export const RoundChoices = memo(function RoundChoices({ detail, colours, selected, showScore, selectRound, pick }: RoundChoicesProps) {
  const { game, rounds } = detail;
  const id = useId();
  const list = useRef<HTMLFieldSetElement>(null);
  const coachTeam = game.teams.find((team) => colours.get(team.id) === "coach");
  const round = rounds?.find((item) => item.number === selected);

  // A narrow bar scrolls its rounds sideways. A round chosen elsewhere (the Economy chart) is brought into view by
  // moving the list alone: scrollIntoView would also scroll the page, and any scrolling ancestor, toward the bar.
  useEffect(() => {
    const bar = list.current;
    const input = bar?.querySelector<HTMLInputElement>("input:checked");
    const chosen = input?.parentElement;
    if (!bar || !input || !chosen) return;
    // Playback and the [ and ] keys change the round too. Focus on a round button goes along, so the next key starts from
    // the round that is shown.
    if (input.type === "radio" && bar.contains(document.activeElement)) input.focus({ preventScroll: true });
    const within = bar.getBoundingClientRect();
    const chip = chosen.getBoundingClientRect();
    // The bar's padding keeps the chosen round's pointer and focus ring clear of the edge.
    const margin = 4;
    if (chip.left < within.left + margin) bar.scrollLeft += chip.left - within.left - margin;
    else if (chip.right > within.right - margin) bar.scrollLeft += chip.right - within.right + margin;
  }, [selected]);

  return (
    <>
      {rounds?.length ? (
        <fieldset ref={list} className="review-rounds">
          <legend className="sr-only">{pick ? "Pick rounds for the heat map" : "Choose a round"}</legend>
          {roundHalves(rounds, coachTeam).map((half, index) => (
            <div key={half.key} role="group" aria-labelledby={`${id}-${index}`} className="review-half"
              style={{ "--rounds": half.rounds.length } as CSSProperties}>
              <span id={`${id}-${index}`} className="review-half-label">{half.label}</span>
              <div className="review-half-rounds">
                {half.rounds.map((item) => {
                  const result = roundResult(item, game.teams);
                  const winner = result.winner;
                  const label = `Round ${item.number}, ${winner?.name?.trim() || "winner unknown"}`;
                  const checked = selected === item.number;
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
                    <label key={item.number} className="review-round"
                      title={showScore ? `Round ${item.number}, ${result.label}` : label}
                      data-team={winner && colours.get(winner.id)}>
                      <input type="radio" name="review-round" aria-label={label}
                        checked={checked} onChange={() => selectRound(item.number)}
                        onClick={checked ? () => selectRound(item.number) : undefined} />
                      <span>{item.number}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          ))}
        </fieldset>
      ) : <p className="review-rounds-missing">{detail.missing.rounds ?? "No rounds recorded."}</p>}
      {round && showScore && <RoundScore round={round} teams={game.teams} />}
    </>
  );
});

/** The score after a round, as the service counted it. */
function RoundScore({ round, teams }: { round: Round; teams: Team[] }) {
  const score = teams.map((team) => ({
    name: team.name?.trim() || "Team unknown",
    won: round.score_after?.find((item) => item.team_id === team.id)?.rounds_won,
  }));
  const known = score.length === 2 && score.every((team) => team.won !== undefined);
  return (
    <p className="review-round-score">
      {known ? (
        <>
          <b aria-hidden="true">{score[0].won} - {score[1].won}</b>
          <span className="sr-only">{score.map((team) => `${team.name} ${team.won}`).join(", ")}</span>
        </>
      ) : <span title={round.missing.score_after}>Score unknown</span>}{" "}
      <span>after round {round.number}</span>
    </p>
  );
}
