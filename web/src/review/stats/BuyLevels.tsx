import { useEffect, useId, useState, type CSSProperties, type FocusEvent, type PointerEvent } from "react";
import { formatValue, type EconomyRule } from "./economy";

/**
 * The info button after the Economy heading, as on the prototype's Economy board. Its card names the three buy levels
 * from the rule the service sent, and how pistol rounds are counted.
 *
 * The card shows only by its open state, which is the one place that says whether it is open: the mouse coming over
 * it opens it until the mouse leaves, a click keeps it open, and Escape closes it, even with the mouse still on it.
 */
export function BuyLevels({ rule }: { rule: EconomyRule }) {
  const id = useId();
  const [open, setOpen] = useState<false | "hover" | "click">(false);
  // The bar runs to the full-buy line and a little beyond, so the full-buy part has room for its colour.
  const end = rule.full_buy_from * 1.4;
  const share = (value: number) => `${value / end * 100}%`;

  function leave(event: FocusEvent<HTMLSpanElement>) {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }

  // Only a mouse hovers. A touch would open the card on its way to the click, which would then close it.
  const mouse = (event: PointerEvent) => event.pointerType === "mouse";

  // A card the mouse opened closes with Escape wherever the focus is. Escape inside the card is handled below, and
  // goes no further.
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [open]);

  return (
    <span className="buy-levels" onBlur={leave}
      onPointerEnter={(event) => mouse(event) && !open && setOpen("hover")}
      onPointerLeave={(event) => mouse(event) && open === "hover" && setOpen(false)}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.stopPropagation();
          setOpen(false);
        }
      }}>
      <button type="button" className="buy-levels-button" aria-label="Buy levels" aria-expanded={Boolean(open)}
        aria-controls={id} onClick={() => setOpen(open === "click" ? false : "click")}>
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
          <path d="M8 7v4.2M8 4.6v.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>
      <span id={id} className="buy-levels-card" role="region" aria-label="Buy levels" data-open={open || undefined}>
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
        <span className="buy-levels-row" data-level="full"><i /><b>Full buy</b><em>{formatValue(rule.full_buy_from)} or more</em></span>
        <span className="buy-levels-row" data-level="half"><i /><b>Half buy</b><em>From {formatValue(rule.half_buy_from)}</em></span>
        <span className="buy-levels-row" data-level="eco"><i /><b>Eco</b><em>Under {formatValue(rule.half_buy_from)}</em></span>
        <span className="buy-levels-foot">{rule.summary}</span>
      </span>
    </span>
  );
}
