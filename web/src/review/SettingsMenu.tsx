import { useContext, useId, type KeyboardEvent } from "react";
import { AppearanceContext } from "../map/appearance";
import type { Appearance } from "../map/appearance";
import type { PlayerSettings } from "./playerSettings";
import "./settings.css";

/** How many of the map's places are named on it. */
export type Callouts = "off" | "sites" | "main" | "all";
const callouts: Record<Callouts, string> = { off: "None", sites: "Sites", main: "Main", all: "All" };
const icons = { small: "Small", medium: "Medium", large: "Large" };
const iconBackgrounds = { none: "None", light: "Light", solid: "Solid" };
const viewFrom = { attacker: "Attacker side", defender: "Defender side" };
const movement = { smooth: "Smooth", recorded: "Recorded spots", routes: "Routes" };

/** The map's look with how many places it names. A map that only knows names on or off reads Main as on. */
type MapLook = Appearance & { callouts?: Callouts };

/** A row of choices, one of them on. The arrow keys move along the row. */
function Choice<T extends string>({ label, options, value, pick, wide = false }: {
  label: string; options: Record<T, string>; value: T; pick: (value: T) => void; wide?: boolean;
}) {
  const id = useId();
  const keys = Object.keys(options) as T[];
  function move(event: KeyboardEvent<HTMLSpanElement>) {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    const next = keys[(keys.indexOf(value) + step + keys.length) % keys.length];
    pick(next);
    event.currentTarget.querySelectorAll("button")[keys.indexOf(next)]?.focus();
  }
  return (
    <div className="settings-row" data-wide={wide || undefined}>
      <span id={id}>{label}</span>
      <span className="settings-choice" role="group" aria-labelledby={id} onKeyDown={move}>
        {keys.map(option =>
          <button key={option} type="button" aria-pressed={option === value} onClick={() => pick(option)}>{options[option]}</button>)}
      </span>
    </div>
  );
}

function Switch({ label, on, turn, note }: { label: string; on: boolean; turn: (on: boolean) => void; note?: string }) {
  return (
    <button type="button" className="settings-switch" role="switch" aria-checked={on} aria-disabled={note ? true : undefined}
      title={note} onClick={() => { if (!note) turn(!on); }}>
      <span>{label}</span><i aria-hidden="true" />
    </button>
  );
}

/**
 * The gear's pop-up. Map: how the map looks, saved as the map's look in this browser, and the Map key. Playing: what the
 * timeline shows and how rounds play, saved as the player's settings. Skip the buy phase needs the round's barrier
 * drop, so it says so on a round that doesn't have one.
 */
export function SettingsMenu({ change, keyList, settings, setSettings, slow, setSlow, dropKnown }: {
  /** Saves the map's look. Left out when the map is unknown, so there is no map to set up. */
  change?: (value: Appearance) => void;
  /** Where the replay map puts its key, when the Replay is on screen. */
  keyList?: (element: HTMLUListElement | null) => void;
  settings: PlayerSettings; setSettings: (value: PlayerSettings) => void;
  slow: boolean; setSlow: (slow: boolean) => void;
  /** Whether the round on screen has a recorded barrier drop. */
  dropKnown: boolean;
}) {
  const value = useContext(AppearanceContext) as MapLook;
  const keyId = useId();
  const set = (part: Partial<MapLook>) => change?.({ ...value, ...part });
  const play = (part: Partial<PlayerSettings>) => setSettings({ ...settings, ...part });
  const named = value.callouts ?? (value.areaNames ? "main" : "off");
  return (
    <div className="settings">
      {change && <section className="settings-group" aria-labelledby={`${keyId}-map`}>
        <h3 id={`${keyId}-map`}>Map</h3>
        <Choice label="Callouts" options={callouts} value={named}
          pick={callouts => set({ callouts, areaNames: callouts !== "off" })} />
        <Switch label="Player names" on={value.nameplates} turn={nameplates => set({ nameplates })} />
        <Choice label="Agent icons" options={icons} value={value.icons} pick={icons => set({ icons })} />
        <Choice label="Icon background" options={iconBackgrounds} value={value.iconBackground}
          pick={iconBackground => set({ iconBackground })} />
        <Choice label="Player movement" options={movement} value={value.movement} wide pick={movement => set({ movement })} />
        {/* Only Smooth estimates a way of travel to point a cone along. */}
        {value.movement === "smooth"
          && <Switch label="Travel cones" on={!!value.travelCones} turn={travelCones => set({ travelCones })} />}
        <Choice label="View from" options={viewFrom} value={value.viewFrom} wide pick={viewFrom => set({ viewFrom })} />
      </section>}
      <section className="settings-group" aria-labelledby={`${keyId}-play`}>
        <h3 id={`${keyId}-play`}>Playing</h3>
        <Switch label="Kills on the bar" on={settings.kills} turn={kills => play({ kills })} />
        <Switch label="Abilities on the bar" on={settings.abilities} turn={abilities => play({ abilities })} />
        <Switch label="Slow motion" on={slow} turn={setSlow} />
        <Switch label="Skip the buy phase" on={settings.skipBuy && dropKnown} turn={skipBuy => play({ skipBuy })}
          note={dropKnown ? undefined : "This round's barrier drop was not recorded, so its buy phase can't be skipped."} />
        <Switch label="Play the next round by itself" on={settings.autoNext} turn={autoNext => play({ autoNext })} />
      </section>
      {keyList && (
        <section className="settings-group settings-key" aria-labelledby={`${keyId}-key`}>
          <h3 id={`${keyId}-key`}>Map key</h3>
          <ul ref={keyList} />
        </section>
      )}
    </div>
  );
}
