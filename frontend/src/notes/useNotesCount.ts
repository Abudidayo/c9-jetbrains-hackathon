import { useAppStore } from "@/store";

/** How many rows the Notes panel lists: every pinned item, plus the notes that are always shown. */
export function useNotesCount(): number {
  return useAppStore(
    (state) => state.board?.items.filter((item) => item.pin !== null || item.kind === "note").length ?? 0,
  );
}
