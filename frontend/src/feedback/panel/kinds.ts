import type { MatchTimeline } from "@/contract/match-timeline";
import type { Observation, ObservationKind, SkippedItem } from "../types";

/**
 * What the panel calls a kind. `first_contact_location` covers two different statements (where the first kill
 * happened, which site was planted), and a coach filters for them separately, so they are two kinds here.
 */
export type PanelKind = "utility_order" | "cast_area" | "plant_site" | "first_kill_area" | "first_death";

/** Display order of the kinds (filter chips and the "left out" list). */
export const PANEL_KINDS: readonly PanelKind[] = [
  "utility_order",
  "cast_area",
  "plant_site",
  "first_kill_area",
  "first_death",
];

/** Small plain labels shown on a card and on the filter chips. */
export const KIND_LABELS: Record<PanelKind, string> = {
  utility_order: "Opening utility order",
  cast_area: "Cast area",
  plant_site: "Plant site",
  first_kill_area: "First kill area",
  first_death: "First death",
};

export function panelKindOf(observation: Observation): PanelKind {
  switch (observation.kind) {
    case "opening_utility_order":
      return "utility_order";
    case "opening_cast_area":
      return "cast_area";
    case "first_death_player":
      return "first_death";
    case "first_contact_location":
      return observation.detail.subject === "plant_site" ? "plant_site" : "first_kill_area";
  }
}

/** Where a skipped count belongs. `first_contact_location` is both the first kill area and the plant site. */
export function skippedScopeLabel(kind: SkippedItem["kind"]): string {
  const labels: Record<ObservationKind | "all", string> = {
    all: "Whole match",
    opening_utility_order: KIND_LABELS.utility_order,
    opening_cast_area: KIND_LABELS.cast_area,
    first_contact_location: `${KIND_LABELS.first_kill_area} and ${KIND_LABELS.plant_site.toLowerCase()}`,
    first_death_player: KIND_LABELS.first_death,
  };
  return labels[kind];
}

const UNIT_NAMES: Record<SkippedItem["unit"], [one: string, many: string]> = {
  casts: ["cast", "casts"],
  rounds: ["round", "rounds"],
  kills: ["kill", "kills"],
  plants: ["plant", "plants"],
  team_sides: ["team side", "team sides"],
};

/** "1 cast", "3 rounds". */
export function countWithUnit(count: number, unit: SkippedItem["unit"]): string {
  const [one, many] = UNIT_NAMES[unit];
  return `${count} ${count === 1 ? one : many}`;
}

/** "m:ss" of a time in ms from the barrier drop. Whole seconds (rounded down), so 59 999 ms reads 0:59. */
export function formatMoment(tMs: number): string {
  const total = Math.floor(Math.max(0, tMs) / 1000);
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, "0")}`;
}

const SOURCE_NAMES: Record<MatchTimeline["source"]["kind"], string> = {
  synthetic: "Synthetic sample",
  vrf: "Replay file import",
  grid: "GRID series",
  manual: "Entered by hand",
};

/** Where the match came from, in words. A hand-made fixture is always called a synthetic sample. */
export function sourceName(match: MatchTimeline): string {
  return match.synthetic ? SOURCE_NAMES.synthetic : SOURCE_NAMES[match.source.kind];
}
