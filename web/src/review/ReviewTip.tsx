import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { visibleViewport } from "./snapshot/snapshotView";

const GAP = 8;

/** The round buy card and the review panels show their tips beside the item, outside the scrolling panel. */
export function TipBox({ anchor, card, cardPlace, children }: {
  anchor: HTMLElement; card?: RefObject<HTMLDivElement | null>; cardPlace?: CSSProperties; children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>({ visibility: "hidden" });
  useLayoutEffect(() => {
    const parent = card?.current ?? anchor.closest(".review-side, .stats-panel");
    const fit = () => {
      const element = box.current;
      if (!element) return;
      const viewport = visibleViewport();
      const row = anchor.getBoundingClientRect();
      const bounds = parent?.getBoundingClientRect() ?? viewport;
      element.style.maxWidth = `${Math.min(280, Math.max(0, viewport.right - viewport.left - 2 * GAP))}px`;
      const { width, height } = element.getBoundingClientRect();
      const left = Math.max(viewport.left + GAP, Math.min(row.left + (row.width - width) / 2, viewport.right - width - GAP));
      const above = row.top - height - GAP;
      const top = above >= viewport.top + GAP ? above
        : Math.max(viewport.top + GAP, Math.min(row.bottom + GAP, viewport.bottom - height - GAP));
      const outside = row.bottom <= Math.max(bounds.top, viewport.top) || row.top >= Math.min(bounds.bottom, viewport.bottom);
      setStyle({ top, left, maxWidth: element.style.maxWidth, visibility: outside ? "hidden" : undefined });
    };
    fit();
    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", fit);
    viewport?.addEventListener("scroll", fit);
    window.addEventListener("scroll", fit, true);
    return () => {
      viewport?.removeEventListener("resize", fit);
      viewport?.removeEventListener("scroll", fit);
      window.removeEventListener("scroll", fit, true);
    };
  }, [anchor, card, cardPlace, children]);
  return createPortal(
    <div ref={box} className="round-buy-tip popup-surface" style={style} role="tooltip" aria-hidden={card ? true : undefined}>
      {children}
    </div>, document.body,
  );
}

/**
 * Like a buy card detail, a tap keeps the words up until the next tap elsewhere. They are about one round: another
 * round closes them, and the keyboard keeps its place.
 */
export function ReviewTip({ as: Tag = "span", className, round, text, children }: {
  as?: "span" | "p"; className: string; round: number; text: string; children: ReactNode;
}) {
  const [opened, setOpened] = useState<{ anchor: HTMLElement; round: number } | null>(null);
  if (opened && opened.round !== round) setOpened(null);
  const anchor = opened?.round === round ? opened.anchor : null;
  const show = (element: HTMLElement | null) => setOpened(element && { anchor: element, round });
  useEffect(() => {
    if (!anchor) return;
    const outside = (event: PointerEvent) => {
      if (!anchor.contains(event.target as Node)) setOpened(null);
    };
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Used: a note open beside the map stays, for the next Escape.
      event.preventDefault();
      setOpened(null);
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", dismiss, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", dismiss, true);
    };
  }, [anchor]);

  return (
    <Tag className={className} tabIndex={0} title={anchor ? undefined : text}
      onPointerEnter={event => { if (event.pointerType !== "touch") show(event.currentTarget); }}
      onPointerLeave={event => { if (event.pointerType !== "touch") show(null); }}
      onClick={event => show(event.currentTarget)} onFocus={event => show(event.currentTarget)} onBlur={() => show(null)}>
      {children}
      {anchor && <TipBox anchor={anchor}>{text}</TipBox>}
    </Tag>
  );
}
