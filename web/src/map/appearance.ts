import { createContext, useCallback, useState } from "react";
import { movements } from "./movement";
import type { Movement } from "./movement";
import type { Side } from "./orientation";

/** How many of the map's places are named on it. */
export type Callouts = "off" | "sites" | "main" | "all";

/** How the coach wants the map to look. Every map inside one AppearanceContext looks the same. */
export interface Appearance {
  icons: "small" | "medium" | "large";
  iconBackground: "none" | "light" | "solid";
  nameplates: boolean;
  callouts: Callouts;
  travelCones?: boolean;
  viewFrom: Side;
  /** How players move between the places the feed recorded for them. */
  movement: Movement;
}

// Smooth is the default: it puts each player on every recorded place at its recorded time and moves them at no more
// than a run in between, so it is nearer where they were than a place held until the next record, and it never jumps.
export const defaultAppearance: Appearance = {
  icons: "medium", iconBackground: "light", nameplates: false, callouts: "main", travelCones: true, viewFrom: "attacker",
  movement: "smooth",
};

export const AppearanceContext = createContext(defaultAppearance);

/** Small is 36 map units and Large 62.4, around Medium's 48 (D-066). */
export const iconScale = { small: 36 / 48, medium: 1, large: 1.3 };

const STORAGE_KEY = "scouter.appearance";
const choices: { [K in keyof Appearance]: readonly Appearance[K][] } = {
  icons: ["small", "medium", "large"],
  iconBackground: ["none", "light", "solid"],
  nameplates: [true, false],
  callouts: ["off", "sites", "main", "all"],
  travelCones: [true, false],
  viewFrom: ["attacker", "defender"],
  movement: movements,
};

/** The look this browser last chose, with the default for anything it never chose or that is no longer a choice. */
export function storedAppearance(): Appearance {
  let stored: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    if (parsed && typeof parsed === "object") stored = parsed as Record<string, unknown>;
  } catch {
    // Storage that can't be read, or isn't ours, leaves the default look.
  }
  const look: Record<string, unknown> = { ...defaultAppearance };
  // The names were only on or off before the callouts had four choices, so a coach who turned them off keeps them off.
  if (stored.areaNames === false) look.callouts = "off";
  for (const [key, options] of Object.entries(choices)) {
    if ((options as readonly unknown[]).includes(stored[key])) look[key] = stored[key];
  }
  return look as unknown as Appearance;
}

/** The coach's look, remembered in this browser. */
export function useStoredAppearance() {
  const [appearance, setAppearance] = useState(storedAppearance);
  const change = useCallback((next: Appearance) => {
    setAppearance(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Without storage the look still applies for this visit.
    }
  }, []);
  return [appearance, change] as const;
}
