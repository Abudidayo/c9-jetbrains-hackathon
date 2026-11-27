import { useAppStore } from "@/store";

/**
 * A hidden element carrying what is on the board and in the history as data attributes, so end-to-end tests can check
 * the document (the canvas holds pixels, not items). It renders nothing a person sees or hears.
 */
export function BoardSummary() {
  const items = useAppStore((state) => state.board?.items);
  const selected = useAppStore((state) => state.selectedItemIds.length);
  const undoSteps = useAppStore((state) => state.boardPast.length);
  const redoSteps = useAppStore((state) => state.boardFuture.length);
  const count = (kind: string) => (items ?? []).filter((item) => item.kind === kind).length;
  return (
    <div
      hidden
      data-testid="board-summary"
      data-tokens={count("token")}
      data-drawings={count("drawing")}
      data-notes={count("note")}
      data-selected={selected}
      data-undo-steps={undoSteps}
      data-redo-steps={redoSteps}
    />
  );
}
