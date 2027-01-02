/** The visible height of Stats, which scrolls in its own panel on desktop and with the page on mobile. */
export function statsViewport(element: HTMLElement) {
  const panel = element.closest(".stats-panel");
  if (panel && getComputedStyle(panel).overflowY === "auto") {
    const { top, bottom } = panel.getBoundingClientRect();
    return { top: Math.max(0, top), bottom: Math.min(window.innerHeight, bottom) };
  }
  return { top: 0, bottom: window.innerHeight };
}
