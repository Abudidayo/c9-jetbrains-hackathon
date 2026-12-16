import { memo, useEffect, useId, useRef, useState, type CSSProperties, type FocusEvent, type PointerEvent } from "react";
import { createPortal } from "react-dom";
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

/** A round chip's tooltip, above the chip as on the board. The first chip's lines up with its left edge, the last's with
 * its right edge, so neither runs off the bar. */
interface ChipTip {
  text: string;
  left: number;
  top: number;
  align: "start" | "center" | "end";
}

function tipAt(chip: Element, text: string, align: ChipTip["align"]): ChipTip {
  const box = chip.getBoundingClientRect();
  const left = align === "start" ? box.left : align === "end" ? box.right : box.left + box.width / 2;
  return { text, left, top: box.top, align };
}

function focusVisible(element: Element) {
  try {
    return element.matches(":focus-visible");
  } catch {
    return true;
  }
}

export const RoundChoices = memo(function RoundChoices({ detail, colours, selected, showScore, selectRound, pick }: RoundChoicesProps) {
  const { game, rounds } = detail;
  const id = useId();
  const list = useRef<HTMLFieldSetElement>(null);
  const coachTeam = game.teams.find((team) => colours.get(team.id) === "coach");
  const round = rounds?.find((item) => item.number === selected);
  const [tip, setTip] = useState<ChipTip | null>(null);

  // The tooltip is placed on the page, outside the bar that scrolls its rounds, so it is never clipped. It goes when
  // anything scrolls or the window changes size, as it would no longer sit over its chip.
  useEffect(() => {
    if (!tip) return;
    const hide = () => setTip(null);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [tip]);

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
        <fieldset ref={list} className="review-rounds" data-scrolls-sideways>
          <legend className="sr-only">{pick ? "Pick rounds for the heat map" : "Choose a round"}</legend>
          {roundHalves(rounds, coachTeam).map((half, index, halves) => (
            <div key={half.key} role="group" aria-labelledby={`${id}-${index}`} className="review-half"
              style={{ "--rounds": half.rounds.length } as CSSProperties}>
              <span id={`${id}-${index}`} className="review-half-label">{half.label}</span>
              <div className="review-half-rounds">
                {half.rounds.map((item, place) => {
                  const result = roundResult(item, game.teams);
                  const winner = result.winner;
                  const winnerName = winner?.name?.trim() || "winner unknown";
                  const label = `Round ${item.number}, ${winnerName}`;
                  const checked = selected === item.number;
                  const align = index === 0 && place === 0 ? "start"
                    : index === halves.length - 1 && place === half.rounds.length - 1 ? "end" : "center";
                  // On hover, and on focus from the keyboard. Where the result is kept out of view, it names only the
                  // team whose colour the chip has.
                  const tipEvents = (text: string) => ({
                    onPointerEnter: (event: PointerEvent<HTMLLabelElement>) => setTip(tipAt(event.currentTarget, text, align)),
                    onPointerLeave: () => setTip(null),
                    onFocus: (event: FocusEvent<HTMLLabelElement>) => {
                      if (focusVisible(event.target)) setTip(tipAt(event.currentTarget, text, align));
                    },
                    onBlur: () => setTip(null),
                  });
                  if (pick) {
                    const allowed = pick.canPick(item);
                    const why = allowed ? label : `Round ${item.number}: ${pick.whyNot(item) ?? "not on the side shown"}`;
                    return (
                      <label key={item.number} className="review-round review-pick" {...tipEvents(why)}
                        data-team={winner && colours.get(winner.id)} data-blocked={!allowed || undefined}>
                        <input type="checkbox" aria-label={why} disabled={!allowed}
                          checked={allowed && pick.picked.includes(item.number)} onChange={() => pick.togglePick(item.number)} />
                        <span>{item.number}</span>
                      </label>
                    );
                  }
                  const text = `Round ${item.number}: ${showScore ? result.label : winnerName}`;
                  return (
                    <label key={item.number} className="review-round" {...tipEvents(text)}
                      data-team={winner && colours.get(winner.id)}>
                      <input type="radio" name="review-round" aria-label={label}
                        aria-description={showScore ? result.how : undefined}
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
      {tip && createPortal(
        <span className="review-round-tip" aria-hidden="true" data-align={tip.align}
          style={{ left: tip.left, top: tip.top }}>
          {tip.text}
        </span>,
        document.body,
      )}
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
