import { useEffect, useId, useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type PointerEvent } from "react";
import { buyBands, CHART_TOP, formatValue, type EconomyRule } from "./economy";

type Level = ReturnType<typeof buyBands>[number]["id"];
/** How the card was opened: the mouse over its button, a key press that focused it, or a click that keeps it open. */
type Opened = "hover" | "focus" | "click";

// What each level usually holds, in the board's words. The bounds beside them come from the service's rule.
const levelNotes: Record<Level, string> = {
  full: "Rifles or an Operator, heavy armor, full abilities.",
  half: "SMGs, shotguns or a Marshal, light armor.",
  eco: "Pistols, little or no armor. Saving credits.",
};

const listed = new Intl.ListFormat("en", { type: "conjunction" });

/** A level's bounds as the service's rule draws them. Values are whole credits, so a half buy ends one below a full buy. */
function bounds(level: Level, rule: EconomyRule) {
  if (level === "full") return `${formatValue(rule.full_buy_from)} or more`;
  if (level === "half") return `${formatValue(rule.half_buy_from)} to ${formatValue(rule.full_buy_from - 1)}`;
  return `Under ${formatValue(rule.half_buy_from)}`;
}

/**
 * The board's Buy levels card: the three levels, bounded by the rule the service sent, and how pistol rounds are
 * counted. With a level given, the other two fade, as when the coach points at one level's name on the chart.
 */
function BuyLevelsCard({ rule, id, open, level, className }: {
  rule: EconomyRule; id: string; open: boolean; level?: Level; className?: string;
}) {
  // The bar runs to the chart's usual top, so its parts are in the same proportion as the chart's levels.
  const end = Math.max(CHART_TOP, rule.full_buy_from * 1.25);
  const share = (value: number) => `${value / end * 100}%`;
  return (
    <span id={id} className={["buy-levels-card", className].filter(Boolean).join(" ")} role="region"
      aria-label="Buy levels" data-open={open || undefined} data-level={level}>
      <b className="buy-levels-title">Buy levels</b>
      <span className="buy-levels-lead">Height on the chart: the value of everything the team took into the round, at barrier drop, saved and gifted gear included.</span>
      <span className="buy-levels-bar" aria-hidden="true">
        <i data-level="eco" style={{ width: share(rule.half_buy_from) }} />
        <i data-level="half" style={{ width: share(rule.full_buy_from - rule.half_buy_from) }} />
        <i data-level="full" />
      </span>
      <span className="buy-levels-axis" aria-hidden="true">
        <i style={{ left: 0 } as CSSProperties}>0</i>
        <i style={{ left: share(rule.half_buy_from) }}>{formatValue(rule.half_buy_from)}</i>
        <i style={{ left: share(rule.full_buy_from) }}>{formatValue(rule.full_buy_from)}</i>
      </span>
      {buyBands(rule, end).map((band) => (
        <span key={band.id} className="buy-levels-row" data-level={band.id}>
          <i /><b>{band.name}</b><em>{bounds(band.id, rule)}</em><small>{levelNotes[band.id]}</small>
        </span>
      ))}
      <span className="buy-levels-foot">
        Pistol rounds ({listed.format(rule.pistol_rounds.map(String))}) are their own level, whatever the value.
      </span>
    </span>
  );
}

/** A click leaves the button focused. Only a key press should open the card on focus. */
function keyboardFocus(element: HTMLElement) {
  try {
    return element.matches(":focus-visible");
  } catch {
    return true;
  }
}

// Only a mouse hovers. A touch would open the card on its way to the click, which would then close it.
const mouse = (event: PointerEvent) => event.pointerType === "mouse";

/**
 * Whether a card is open and what opened it, with the board's ways in and out: the mouse coming over its button opens
 * it until the mouse leaves, a key press that focuses the button opens it until the focus leaves, a click keeps it open,
 * and Escape closes it wherever the focus is.
 */
function useCard<T>() {
  const [open, setOpen] = useState<{ what: T; how: Opened } | null>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setOpen(null);
    };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [open]);

  const handlers = (what: T) => ({
    onPointerEnter: (event: PointerEvent<HTMLElement>) => {
      if (mouse(event) && open?.how !== "click") setOpen({ what, how: "hover" });
    },
    onPointerLeave: (event: PointerEvent<HTMLElement>) => {
      if (mouse(event)) setOpen((now) => now?.how === "hover" ? null : now);
    },
    onFocus: (event: FocusEvent<HTMLElement>) => {
      if (keyboardFocus(event.currentTarget) && open?.how !== "click") setOpen({ what, how: "focus" });
    },
    onClick: () => setOpen((now) => now?.how === "click" && now.what === what ? null : { what, how: "click" }),
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      // Escape closes the card and goes no further, so it doesn't also close what the card sits in.
      if (event.key === "Escape" && open) {
        event.stopPropagation();
        setOpen(null);
      }
    },
  });
  // The focus leaving the button and its card closes a card opened by focus or click. Hover is the pointer's to close.
  const leave = (event: FocusEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen((now) => now?.how === "hover" ? now : null);
  };
  return { open, handlers, leave };
}

/**
 * The info button after the Economy heading, as on the prototype's Economy board. Its card names the three buy levels
 * from the rule the service sent, and how pistol rounds are counted.
 */
export function BuyLevels({ rule }: { rule: EconomyRule }) {
  const id = useId();
  const { open, handlers, leave } = useCard<"all">();
  return (
    <span className="buy-levels" onBlur={leave}>
      <button type="button" className="buy-levels-button" aria-label="Buy levels" aria-expanded={Boolean(open)}
        aria-controls={id} {...handlers("all")}>
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
          <path d="M8 7v4.2M8 4.6v.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>
      <BuyLevelsCard rule={rule} id={id} open={Boolean(open)} />
    </span>
  );
}

/**
 * The levels' names beside the chart, as on the board. Pointing at one opens the same Buy levels card beside the names,
 * with that level standing out and the other two faded.
 */
export function BuyLevelNames({ rule, top }: { rule: EconomyRule; top: number }) {
  const id = useId();
  const { open, handlers, leave } = useCard<Level>();
  return (
    <div className="economy-axis" onBlur={leave}>
      {buyBands(rule, top).map((band) => (
        <button key={band.id} type="button" className="economy-band-name" data-band={band.id}
          aria-label={`${band.name}: what it means`} aria-expanded={open?.what === band.id} aria-controls={id}
          style={{ "--at": ((band.from + band.to) / 2) / top } as CSSProperties} {...handlers(band.id)}>
          {band.name}
        </button>
      ))}
      <BuyLevelsCard rule={rule} id={id} open={Boolean(open)} level={open?.what} className="economy-levels-card" />
    </div>
  );
}
