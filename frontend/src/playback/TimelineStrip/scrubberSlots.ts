import type { ComponentType } from "react";
import type { MatchTimeline } from "@/contract/match-timeline";
import type { RoundIndex } from "../engine/roundIndex";

/** What a marker component under the scrubber gets: the match and the round on screen. */
export interface ScrubberMarkerProps {
  match: MatchTimeline;
  round: RoundIndex;
}

/**
 * Other features add markers under the scrubber's rail the same way layers and tools register: a file named
 * `*.scrubber.tsx` anywhere under `src/` that default-exports `{ id, Component }`. `Component` is rendered in a strip
 * as wide as the track (position things with `left: ${tMs / round.endMs * 100}%`). Pointer presses on a marker must
 * call `stopPropagation()` (the scrubber seeks on a press). Used by pinned notes (C9-20).
 */
export interface ScrubberMarkerSlot {
  id: string;
  Component: ComponentType<ScrubberMarkerProps>;
}

const modules = import.meta.glob<{ default: ScrubberMarkerSlot }>("/src/**/*.scrubber.tsx", { eager: true });

export const scrubberMarkerSlots: ScrubberMarkerSlot[] = Object.values(modules)
  .map((module) => module.default)
  .sort((a, b) => a.id.localeCompare(b.id));
