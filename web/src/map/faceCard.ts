import { useLayoutEffect, type RefObject } from "react";

/** A box on the screen, in pixels. */
export interface ScreenBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export type CardSide = "right" | "left" | "below" | "above";

/** Pixels between the face and its card. */
const GAP = 8;

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, Math.max(low, high)));

/**
 * Where a player's card goes beside their face: to the right, else the left, else below, else above, the first side
 * where it fits whole inside `bounds`. It never covers the face. Where no side fits, it takes the side with the most
 * room and stays inside `bounds`. Returns the card's top left corner.
 */
export function cardPlace(face: ScreenBox, card: { width: number; height: number }, bounds: ScreenBox) {
  const { width, height } = card;
  const middleX = (face.left + face.right) / 2;
  const middleY = (face.top + face.bottom) / 2;
  const beside = (left: number) => ({ left, top: clamp(middleY - height / 2, bounds.top, bounds.bottom - height) });
  const across = (top: number) => ({ left: clamp(middleX - width / 2, bounds.left, bounds.right - width), top });
  const sides: { side: CardSide; room: number; place: { left: number; top: number } }[] = [
    { side: "right", room: bounds.right - face.right - GAP - width, place: beside(face.right + GAP) },
    { side: "left", room: face.left - GAP - width - bounds.left, place: beside(face.left - GAP - width) },
    { side: "below", room: bounds.bottom - face.bottom - GAP - height, place: across(face.bottom + GAP) },
    { side: "above", room: face.top - GAP - height - bounds.top, place: across(face.top - GAP - height) },
  ];
  const chosen = sides.find(({ room }) => room >= 0) ?? sides.reduce((best, side) => side.room > best.room ? side : best);
  return {
    side: chosen.side,
    left: clamp(chosen.place.left, bounds.left, bounds.right - width),
    top: clamp(chosen.place.top, bounds.top, bounds.bottom - height),
  };
}

/** Pixels the card keeps from the map's edges. */
const INSET = 4;

/** Puts `tip` beside the face drawn over the others (`.map-player-top`) in `map`, or hides it when that is off the map
 *  or out of the window. */
function placeCard(tip: HTMLElement | null, map: HTMLElement | null) {
  if (!tip || !map) return;
  const face = map.querySelector(".map-player-top foreignObject")?.getBoundingClientRect();
  const box = map.getBoundingClientRect();
  // A map that is not laid out, as in a test, cannot be measured.
  if (!box.width || !box.height) return;
  // Only the part of the map in the window counts: in a small window, as at a large browser zoom, the page scrolls and
  // part of the map is out of it.
  const { clientWidth, clientHeight } = document.documentElement;
  const bounds = {
    left: Math.max(box.left, 0) + INSET, top: Math.max(box.top, 0) + INSET,
    right: Math.min(box.right, clientWidth || window.innerWidth) - INSET,
    bottom: Math.min(box.bottom, clientHeight || window.innerHeight) - INSET,
  };
  const outside = !face || face.right < bounds.left || face.left > bounds.right || face.bottom < bounds.top
    || face.top > bounds.bottom;
  tip.style.visibility = outside ? "hidden" : "";
  if (!face || outside) return;
  const { side, left, top } = cardPlace(face, { width: tip.offsetWidth, height: tip.offsetHeight }, bounds);
  tip.dataset.side = side;
  tip.style.left = `${left - box.left}px`;
  tip.style.top = `${top - box.top}px`;
}

/**
 * Keeps `card` beside the hovered or focused face inside `holder`, the map. The face is measured on the screen, so the
 * card stays beside it whatever part of the map the board shows. It follows the face as it moves, and when the map is
 * resized or the board's view box changes. `drawn` says whether the map, and so its board, is drawn.
 */
export function useFaceCard(card: RefObject<HTMLElement | null>, holder: RefObject<HTMLElement | null>, drawn: boolean) {
  // Each drawing can move the face.
  useLayoutEffect(() => placeCard(card.current, holder.current));
  useLayoutEffect(() => {
    const map = holder.current;
    const board = map?.querySelector("svg.map-board");
    if (!map || !drawn) return;
    const place = () => placeCard(card.current, map);
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    resized?.observe(map);
    const zoomed = typeof MutationObserver === "undefined" || !board ? null : new MutationObserver(place);
    zoomed?.observe(board!, { attributes: true, attributeFilter: ["viewBox", "style", "transform"] });
    return () => {
      resized?.disconnect();
      zoomed?.disconnect();
    };
  }, [card, holder, drawn]);
}
