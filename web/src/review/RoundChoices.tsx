import { memo, useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { components } from "../api/schema";
import type { ApiResult } from "../api/useApi";
import { hovers } from "./hovers";
import { RoundBuyCard, type CardAnchor } from "./RoundBuyCard";
import { buyWords, roundBuys } from "./roundBuys";
import { roundResult } from "./roundResult";
import { roundHalves } from "./roundHalves";
import { kindGlow } from "./stats/economy";
import { RoundPeople } from "../live/TimelinePeople";
import type { TeamColours } from "./useCoachTeam";

type Economy = components["schemas"]["Economy"];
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
  /** Names and colours the winner where the result is shown. */
  showResult: boolean;
  selectRound: (number: number) => void;
  /** Picking rounds for the Heatmap: each round is a check box instead of a choice of one. */
  pick?: RoundPicks;
  /** Each team's buy in every round, read once for the game, for the hover card (D-057). */
  economy: ApiResult<Economy>;
  /** The button that opened the list. */
  button?: RefObject<HTMLElement | null>;
}

/** Where a round's buy card goes: by its chip. A tap on a touch screen keeps it until the next tap elsewhere. */
type OpenCard = CardAnchor & { chip: Element; touch: boolean };

/** Clear of the rounds, so the halves' names stay in view, and centred on the chip. */
function cardAt(chip: Element, round: number, note: string | undefined, button: RefObject<HTMLElement | null> | undefined,
  touch = false, resized = false): OpenCard {
  const box = chip.getBoundingClientRect();
  const list = (chip.closest(".review-pop") ?? chip.closest(".review-rounds"))?.getBoundingClientRect() ?? box;
  return {
    round, note, left: box.left, right: box.right, top: Math.min(list.top, box.top), bottom: Math.max(list.bottom, box.bottom),
    button: button?.current?.getBoundingClientRect(), chip, touch, resized,
  };
}

/** Room kept between a round and the edge of the list, so its focus ring shows whole. */
const listEdge = 6;

/** Scrolls the list a round is in just far enough to show it, and never the page. */
function showInList(item: HTMLElement) {
  for (let box = item.parentElement; box && box !== document.body; box = box.parentElement) {
    if (box.scrollHeight <= box.clientHeight || !/auto|scroll/.test(getComputedStyle(box).overflowY)) continue;
    const top = box.getBoundingClientRect().top + box.clientTop;
    const own = item.getBoundingClientRect();
    if (own.top - listEdge < top) box.scrollTop -= top - own.top + listEdge;
    else if (own.bottom + listEdge > top + box.clientHeight) box.scrollTop += own.bottom + listEdge - top - box.clientHeight;
    return;
  }
}

/** Whether the keyboard is in the card: it then stays, on its round, whatever the mouse passes over. */
const hasFocus = (cardId: string) => Boolean(document.getElementById(cardId)?.contains(document.activeElement));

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

export const RoundChoices = memo(function RoundChoices({ detail, colours, selected, showResult, selectRound, pick, economy, button }: RoundChoicesProps) {
  const { game, rounds } = detail;
  const id = useId();
  const list = useRef<HTMLFieldSetElement>(null);
  const touch = useTouchTap();
  const coachTeam = game.teams.find((team) => colours.get(team.id) === "coach");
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
    // A tapped card stays: the page can scroll it past a mouse that only rests there.
    if (hovers(event) && !card?.touch) setLeaving(true);
  }
  // Leave enough time to cross the half label and the gap between the chip and the card.
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => {
      if (!hasFocus(cardId)) setCard(null);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [leaving, cardId]);

  // The card lives outside the pop-up. Follow the final position of the pop-up as well as scrolling and resize.
  const chip = card?.chip;
  useEffect(() => {
    if (!chip) return;
    const hide = () => setCard(null);
    const { innerWidth: width, innerHeight: height } = window;
    let frame = 0;
    const follow = (event?: Event) => {
      if (event?.target instanceof Element && event.target.id === cardId) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setCard(open => {
        if (open?.chip !== chip) return open;
        const resized = window.innerWidth !== width || window.innerHeight !== height;
        return chip.isConnected ? cardAt(chip, open.round, open.note, button, open.touch, resized) : null;
      }));
    };
    const tapAway = (event: globalThis.PointerEvent) => {
      if (!(event.target instanceof Element && event.target.closest(".review-round, .round-buy-card"))) hide();
    };
    window.addEventListener("scroll", follow, true);
    window.addEventListener("resize", follow);
    document.addEventListener("pointerdown", tapAway, true);
    const popup = chip.closest(".review-pop");
    const moved = new MutationObserver(() => follow());
    if (popup) moved.observe(popup, { attributes: true, attributeFilter: ["style"] });
    return () => {
      moved.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", follow);
      document.removeEventListener("pointerdown", tapAway, true);
    };
  }, [chip, cardId, button]);

  // Playback and the [ and ] keys change the round too. Focus on a round button goes along, so the next key starts from
  // the round that is shown, and the list scrolls only as far as it takes to show that round.
  useEffect(() => {
    const input = list.current?.querySelector<HTMLInputElement>("input[type=radio]:checked");
    if (!input || !list.current?.contains(document.activeElement)) return;
    input.focus({ preventScroll: true });
    if (input.parentElement) showInList(input.parentElement);
  }, [selected]);

  return (
    <>
      {rounds?.length ? (
        <fieldset ref={list} className="review-rounds">
          <legend className="sr-only">{pick ? "Pick rounds for the heat map" : "Choose a round"}</legend>
          {roundHalves(rounds, coachTeam).map((half, index) => (
            <div key={half.key} role="group" aria-labelledby={`${id}-${index}`} className="review-half">
              <span id={`${id}-${index}`} className="review-half-label">{half.label}</span>
              <div className="review-half-rounds">
                {half.rounds.map((item) => {
                  const result = showResult ? roundResult(item, game.teams) : undefined;
                  const winner = result?.winner;
                  const winnerName = winner?.name?.trim() || "winner unknown";
                  const label = showResult ? `Round ${item.number}, ${winnerName}` : `Round ${item.number}`;
                  const checked = selected === item.number;
                  // The kind of round of each team, coach's first (D-057). `data-buy` names the coach's team's kind.
                  const teamBuys = buys?.buys ? roundBuys(buys, item.number, game.teams, colours) : undefined;
                  const coachKind = teamBuys?.find(({ team }) => colours.get(team.id) === "coach")?.buy?.kind;
                  const buyText = teamBuys?.map(({ team, buy }) => buyWords(team, buy)).join(", ");
                  // On hover, on focus from the keyboard, and on a tap. The card names no winner (D-032).
                  const cardEvents = (note?: string) => ({
                    onPointerEnter: (event: PointerEvent<HTMLLabelElement>) => {
                      // A focused card owns Escape and must keep its original chip until focus leaves it.
                      if (hovers(event) && !hasFocus(cardId)) {
                        show(cardAt(event.currentTarget, item.number, note, button));
                      }
                    },
                    onPointerDown: touch.press,
                    onPointerCancel: touch.cancel,
                    onClick: (event: MouseEvent<HTMLLabelElement>) => {
                      if (touch.tapped(event)) show(cardAt(event.currentTarget, item.number, note, button, true));
                    },
                    onPointerLeave: leave,
                    onFocus: (event: FocusEvent<HTMLLabelElement>) => {
                      if (focusVisible(event.target)) show(cardAt(event.currentTarget, item.number, note, button));
                    },
                    onBlur: (event: FocusEvent<HTMLLabelElement>) => {
                      if (event.relatedTarget?.id !== cardId && card?.round === item.number && !card.touch) close();
                    },
                    onKeyDown: (event: KeyboardEvent<HTMLLabelElement>) => {
                      if (event.key === "Escape") {
                        // Used when it closes a card: a note open beside the list stays, for the next Escape.
                        if (card) event.preventDefault();
                        close();
                      }
                      if (event.key === "Enter") {
                        event.preventDefault();
                        show(cardAt(event.currentTarget, item.number, note, button));
                        requestAnimationFrame(() => document.getElementById(cardId)?.focus({ preventScroll: true }));
                      }
                    },
                  });
                  const details = card?.round === item.number ? cardId : undefined;
                  const describe = (words?: string) => [words, details && "Press Enter to read player loadouts."].filter(Boolean).join(". ") || undefined;
                  const buy = coachKind ? kindGlow[coachKind] : undefined;
                  if (pick) {
                    const allowed = pick.canPick(item);
                    const whyNot = allowed ? undefined : pick.whyNot(item) ?? "not on the side shown";
                    const why = whyNot ? `Round ${item.number}: ${whyNot}` : label;
                    return (
                      <label key={item.number} className="review-round" {...cardEvents(whyNot && `Can't be picked: ${whyNot}`)}
                        data-team={winner && colours.get(winner.id)} data-blocked={!allowed || undefined} data-buy={buy}>
                        <input type="checkbox" aria-label={why} aria-description={describe(buyText)} aria-details={details}
                          aria-disabled={!allowed || undefined} checked={allowed && pick.picked.includes(item.number)}
                          onChange={() => { if (allowed) pick.togglePick(item.number); }} />
                        <span>{item.number}</span>
                      </label>
                    );
                  }
                  const description = [result?.how, buyText].filter(Boolean).join(". ");
                  return (
                    <label key={item.number} className="review-round" {...cardEvents()}
                      data-team={winner && colours.get(winner.id)} data-buy={buy}>
                      <input type="radio" name="review-round" aria-label={label}
                        aria-description={describe(description)} aria-details={details}
                        checked={checked} onChange={() => selectRound(item.number)}
                        onClick={checked ? () => selectRound(item.number) : undefined} />
                      <span>{item.number}</span>
                      <RoundPeople roundNumber={item.number} />
                    </label>
                  );
                })}
              </div>
            </div>
          ))}
        </fieldset>
      ) : <p className="review-rounds-missing">{detail.missing.rounds ?? "No rounds recorded."}</p>}
      {card && createPortal(
        <RoundBuyCard key={card.round} id={cardId} anchor={card} economy={economy} teams={game.teams} colours={colours}
          onPointerEnter={keepOpen} onPointerLeave={leave} onBlur={close} onNoRoom={close}
          returnToChip={() => {
            card.chip.querySelector("input")?.focus({ preventScroll: true });
            close();
          }} />,
        document.body,
      )}
    </>
  );
});
