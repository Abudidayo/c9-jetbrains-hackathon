import type { Round } from "@/contract/match-timeline";
import { sideOfTeam } from "../engine/roundIndex";

export type Side = "attacker" | "defender";

/**
 * Who is who on the map. Colour is by SIDE in the round on screen, not by team: a team that attacked in the first half
 * and defends in the second changes colour at half time. Orange and teal stay apart for the common kinds of colour
 * blindness, and neither is the UI accent, the kill red or the spike yellow.
 */
export const SIDE_COLORS: Record<Side, string> = {
  attacker: "#ff8a3d",
  defender: "#2fd0c4",
};

export const SIDE_LABELS: Record<Side, string> = { attacker: "Attackers", defender: "Defenders" };

export const sideColor = (side: Side): string => SIDE_COLORS[side];

/** The colour of a team's players in this round. */
export function teamColorInRound(round: Round, teamId: string): string {
  return sideColor(sideOfTeam(round, teamId));
}

/** Colours of the event markers (not team colours). */
export const EVENT_COLORS = {
  cast: "#b794ff",
  kill: "#ff5d6c",
  plant: "#f2c94c",
  defuse: "#5fd38d",
} as const;

/** The dark outline that keeps every marker readable on any map colour. */
export const MARKER_OUTLINE = "#0b0e13";
