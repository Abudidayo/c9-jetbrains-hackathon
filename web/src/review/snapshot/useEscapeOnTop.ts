import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

const notTyped = new Set(["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"]);

/** A field words are typed in. */
function typing(target: EventTarget | null) {
  return target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && !notTyped.has(target.type))
    || (target instanceof HTMLElement && target.isContentEditable);
}

/**
 * Escape closes what is on top, one thing at a time, for a box such as a snapshot's note. A pop-up open over the box,
 * as Settings' or Share's, closes first, on its own Escape. With the keyboard in the box, the box closes before
 * anything under it sees the key. With the keyboard elsewhere, what has it uses the key first, as the map's text box
 * does, and the box closes only if nothing did. Escape in a field outside the box never closes it, so its words are
 * never thrown away by a key meant for something else.
 */
export function useEscapeOnTop(box: RefObject<HTMLElement | null>, close: () => void) {
  const latest = useRef(close);
  useLayoutEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    const over = (popUps: string) => [...document.querySelectorAll(popUps)]
      .some((element) => !element.contains(box.current) && !box.current?.contains(element));
    const inBox = (event: KeyboardEvent) => event.target instanceof Node && Boolean(box.current?.contains(event.target));
    const closeNow = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      latest.current();
    };
    const first = (event: KeyboardEvent) => {
      // A `.review-pop` hears Escape wherever the keyboard is. Any other, as the heat map's games, only its own.
      if (event.key === "Escape" && inBox(event) && !over(".review-pop")) closeNow(event);
    };
    const last = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || inBox(event) || over(".review-pop, [role=dialog]")
        || typing(event.target)) return;
      closeNow(event);
    };
    document.addEventListener("keydown", first, true);
    window.addEventListener("keydown", last);
    return () => {
      document.removeEventListener("keydown", first, true);
      window.removeEventListener("keydown", last);
    };
  }, [box]);
}
