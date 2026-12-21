import { memo, useEffect, useId, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import type { components } from "../api/schema";
import type { ApiResult } from "../api/useApi";
import { RoundBuyCard, type CardAnchor } from "./RoundBuyCard";
import { buyWords, roundBuys } from "./roundBuys";
import { roundResult } from "./roundResult";
import { roundHalves } from "./roundHalves";
import { kindGlow } from "./stats/economy";
import type { TeamColours } from "./useCoachTeam";

type Economy = components["schemas"]["Economy"];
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
  /** Each team's buy in every round, read once for the game: the chips' glow and the hover card (D-057). */
  economy: ApiResult<Economy>;
}

/** Where a round's buy card goes: over its chip. A tap on a touch screen keeps it until the next tap elsewhere. */
type OpenCard = CardAnchor & { chip: Element; touch: boolean };

/** Over the chip's round bar, so the halves' names stay in view, and centred on the chip. */
function cardAt(chip: Element, round: number, note: string | undefined, touch = false): OpenCard {
  const box = chip.getBoundingClientRect();
  const top = chip.closest(".review-rounds")?.getBoundingClientRect().top ?? box.top;
  return { round, note, left: box.left, right: box.right, top: Math.min(top, box.top), chip, touch };
}

function focusVisible(element: Element) {
  try {
    return element.matches(":focus-visible");
  } catch {
    return true;
  }
}

// Touch enters the chip even at the start of a swipe. Only a tap produces a click.
function useTouchTap() {
  const chip = useRef<HTMLLabelElement | null>(null);
  return {
    press(event: PointerEvent<HTMLLabelElement>) {
      chip.current = event.pointerType === "touch" ? event.currentTarget : null;
    },
    cancel() {
      chip.current = null;
    },
    tapped(event: MouseEvent<HTMLLabelElement>) {
      const tapped = chip.current === event.currentTarget && event.detail > 0;
      chip.current = null;
      return tapped;
    },
  };
}

export const RoundChoices = memo(function RoundChoices({ detail, colours, selected, showScore, selectRound, pick, economy }: RoundChoicesProps) {
  const { game, rounds } = detail;
  const id = useId();
  const list = useRef<HTMLFieldSetElement>(null);
  const touch = useTouchTap();
  const coachTeam = game.teams.find((team) => colours.get(team.id) === "coach");
  const round = rounds?.find((item) => item.number === selected);
  const [card, setCard] = useState<OpenCard | null>(null);
  const buys = economy.data;
  const cardId = `${id}-buys`;
  const [leaving, setLeaving] = useState(false);
  const keepOpen = () => setLeaving(false);
  const close = () => setCard(null);
  function show(next: OpenCard) {
    keepOpen();
    setCard(next);
  }
  function leave(event: PointerEvent) {
    if (event.pointerType !== "touch") setLeaving(true);
  }
  // Leave enough time to cross the half label and the gap between the chip and the card.
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => {
      if (document.activeElement?.id !== cardId) setCard(null);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [leaving, cardId]);

  // The card is placed on the page, outside the bar that scrolls its rounds, so it is never clipped. When anything
  // scrolls or the window changes size, it moves with its chip: choosing a round scrolls the bar to it. One opened by a
  // tap stays open while scrolling the card itself.
  const cardOpen = card !== null;
  useEffect(() => {
    if (!cardOpen) return;
    const hide = () => setCard(null);
    const follow = (event: Event) => {
      if (event.target instanceof Element && event.target.id === cardId) return;
      setCard((open) => open && (open.chip.isConnected ? cardAt(open.chip, open.round, open.note, open.touch) : null));
    };
    const tapAway = (event: globalThis.PointerEvent) => {
      if (!(event.target instanceof Element && event.target.closest(".review-round, .round-buy-card"))) hide();
    };
    window.addEventListener("scroll", follow, true);
    window.addEventListener("resize", follow);
    document.addEventListener("pointerdown", tapAway, true);
    return () => {
      window.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", follow);
      document.removeEventListener("pointerdown", tapAway, true);
    };
  }, [cardOpen, cardId]);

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
          {roundHalves(rounds, coachTeam).map((half, index) => (
            <div key={half.key} role="group" aria-labelledby={`${id}-${index}`} className="review-half"
              style={{ "--rounds": half.rounds.length } as CSSProperties}>
              <span id={`${id}-${index}`} className="review-half-label">{half.label}</span>
              <div className="review-half-rounds">
                {half.rounds.map((item) => {
                  const result = roundResult(item, game.teams);
                  const winner = result.winner;
                  const winnerName = winner?.name?.trim() || "winner unknown";
                  const label = `Round ${item.number}, ${winnerName}`;
                  const checked = selected === item.number;
                  // The kind of round of each team, coach's first. The chip glows in the coach's team's kind (D-057).
                  const teamBuys = buys?.buys ? roundBuys(buys, item.number, game.teams, colours) : undefined;
                  const coachKind = teamBuys?.find(({ team }) => colours.get(team.id) === "coach")?.buy?.kind;
                  const buyText = teamBuys?.map(({ team, buy }) => buyWords(team, buy)).join(", ");
                  // On hover, on focus from the keyboard, and on a tap. The card names no winner (D-032).
                  const cardEvents = (note?: string) => ({
                    onPointerEnter: (event: PointerEvent<HTMLLabelElement>) => {
                      // A focused card owns Escape and must keep its original chip until focus leaves it.
                      if (event.pointerType !== "touch" && document.activeElement?.id !== cardId) {
                        show(cardAt(event.currentTarget, item.number, note));
                      }
                    },
                    onPointerDown: touch.press,
                    onPointerCancel: touch.cancel,
                    onClick: (event: MouseEvent<HTMLLabelElement>) => {
                      if (touch.tapped(event)) show(cardAt(event.currentTarget, item.number, note, true));
                    },
                    onPointerLeave: leave,
                    onFocus: (event: FocusEvent<HTMLLabelElement>) => {
                      if (focusVisible(event.target)) show(cardAt(event.currentTarget, item.number, note));
                    },
                    onBlur: (event: FocusEvent<HTMLLabelElement>) => {
                      if (event.relatedTarget?.id !== cardId && card?.round === item.number && !card.touch) close();
                    },
                    onKeyDown: (event: KeyboardEvent<HTMLLabelElement>) => {
                      if (event.key === "Escape") close();
                      if (event.key === "Enter") {
                        event.preventDefault();
                        show(cardAt(event.currentTarget, item.number, note));
                        requestAnimationFrame(() => document.getElementById(cardId)?.focus({ preventScroll: true }));
                      }
                    },
                  });
                  const details = card?.round === item.number ? cardId : undefined;
                  const describe = (words?: string) => [words, details && "Press Enter to read player loadouts."].filter(Boolean).join(". ") || undefined;
                  const glow = coachKind ? kindGlow[coachKind] : undefined;
                  if (pick) {
                    const allowed = pick.canPick(item);
                    const whyNot = allowed ? undefined : pick.whyNot(item) ?? "not on the side shown";
                    const why = whyNot ? `Round ${item.number}: ${whyNot}` : label;
                    return (
                      <label key={item.number} className="review-round review-pick" {...cardEvents(whyNot && `Can't be picked: ${whyNot}`)}
                        data-team={winner && colours.get(winner.id)} data-blocked={!allowed || undefined} data-buy={glow}>
                        <input type="checkbox" aria-label={why} aria-description={describe(buyText)} aria-details={details}
                          aria-disabled={!allowed || undefined} checked={allowed && pick.picked.includes(item.number)}
                          onChange={() => { if (allowed) pick.togglePick(item.number); }} />
                        <span>{item.number}</span>
                      </label>
                    );
                  }
                  const description = [showScore ? result.how : undefined, buyText].filter(Boolean).join(". ");
                  return (
                    <label key={item.number} className="review-round" {...cardEvents()}
                      data-team={winner && colours.get(winner.id)} data-buy={glow}>
                      <input type="radio" name="review-round" aria-label={label}
                        aria-description={describe(description)} aria-details={details}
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
      {card && createPortal(
        <RoundBuyCard key={card.round} id={cardId} anchor={card} economy={economy} teams={game.teams} colours={colours}
          onPointerEnter={keepOpen} onPointerLeave={leave} onBlur={close}
          returnToChip={() => {
            card.chip.querySelector("input")?.focus({ preventScroll: true });
            close();
          }} />,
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
