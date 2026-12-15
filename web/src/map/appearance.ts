import { createContext } from "react";
import type { Side } from "./orientation";

/** How the coach wants the map to look. Every map inside one AppearanceContext looks the same. */
export interface Appearance {
  icons: "small" | "medium" | "large";
  iconBackground: "none" | "light" | "solid";
  nameplates: boolean;
  areaNames: boolean;
  travelCones?: boolean;
  viewFrom: Side;
}

export const defaultAppearance: Appearance = {
  icons: "medium", iconBackground: "light", nameplates: false, areaNames: true, travelCones: true, viewFrom: "attacker",
};

export const AppearanceContext = createContext(defaultAppearance);

/** The prototype's icons are 22, 30 and 40 pixels. */
export const iconScale = { small: 22 / 30, medium: 1, large: 40 / 30 };
