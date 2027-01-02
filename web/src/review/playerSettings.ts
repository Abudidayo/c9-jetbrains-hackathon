import { useCallback, useState } from "react";

/** How the coach wants the round player to play, remembered in this browser like the map's look. */
export interface PlayerSettings {
  /** A skull on the timeline for each kill. */
  kills: boolean;
  /** A dot on the timeline for each use of an ability. */
  abilities: boolean;
  /** A round opens at its barrier drop, when the record has it, instead of at the start of the buy phase. */
  skipBuy: boolean;
  /** The next round plays on its own once a round ends. */
  autoNext: boolean;
  /** The note bar over the player, to write while you watch. Turned on and off from the player itself. */
  noteBar: boolean;
}

export const defaultPlayerSettings: PlayerSettings = {
  kills: true, abilities: true, skipBuy: true, autoNext: true, noteBar: false,
};

const STORAGE_KEY = "scouter.player";

/** The settings this browser last chose, with the default for anything it never chose. */
export function storedPlayerSettings(): PlayerSettings {
  let stored: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    if (parsed && typeof parsed === "object") stored = parsed as Record<string, unknown>;
  } catch {
    // Storage that can't be read, or isn't ours, leaves the defaults.
  }
  const settings = { ...defaultPlayerSettings };
  for (const key of Object.keys(settings) as (keyof PlayerSettings)[]) {
    if (typeof stored[key] === "boolean") settings[key] = stored[key];
  }
  return settings;
}

export function usePlayerSettings() {
  const [settings, setSettings] = useState(storedPlayerSettings);
  const change = useCallback((next: PlayerSettings) => {
    setSettings(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Without storage the settings still apply for this visit.
    }
  }, []);
  return [settings, change] as const;
}
