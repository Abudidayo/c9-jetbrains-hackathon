import { useEffect, type RefObject } from "react";

const focusable = "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), "
  + "[tabindex]:not([tabindex='-1'])";

/**
 * Keeps the Tab key inside `box` while it is on screen: from its last control to its first, and back. Whatever is
 * under it can't be reached until it closes, and where the focus goes then is up to whoever closes it. A pop-up opened
 * over it, as Settings', keeps Tab until it closes.
 */
export function useFocusTrap(box: RefObject<HTMLElement | null>) {
  useEffect(() => {
    function keys(event: KeyboardEvent) {
      const element = box.current;
      if (event.key !== "Tab" || !element) return;
      const controls = [...element.querySelectorAll<HTMLElement>(focusable)].filter((control) => !control.closest("[inert]"));
      if (!controls.length) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      const at = document.activeElement;
      const inside = at instanceof Node && element.contains(at);
      if (!inside && at?.closest("[role=dialog]")) return;
      if (event.shiftKey ? !inside || at === first : !inside || at === last) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus({ preventScroll: true });
      }
    }
    document.addEventListener("keydown", keys, true);
    return () => document.removeEventListener("keydown", keys, true);
  }, [box]);
}
