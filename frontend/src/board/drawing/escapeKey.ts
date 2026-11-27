/** Calls `onEscape` when Escape is pressed (anywhere) until the returned function is called. For gestures in progress. */
export function listenForEscape(onEscape: () => void): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") onEscape();
  };
  window.addEventListener("keydown", onKeyDown);
  return () => window.removeEventListener("keydown", onKeyDown);
}
