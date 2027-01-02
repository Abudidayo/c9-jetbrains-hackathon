import { useContext, useId, type KeyboardEvent } from "react";
import { AppearanceContext } from "../map/appearance";
import type { Appearance, Callouts } from "../map/appearance";
import type { PlayerSettings } from "./playerSettings";
import "./settings.css";

const callouts: Record<Callouts, string> = { off: "None", sites: "Sites", main: "Main", all: "All" };
const icons = { small: "Small", medium: "Medium", large: "Large" };
const iconBackgrounds = { none: "None", light: "Light", solid: "Solid" };
const viewFrom = { attacker: "Attacker side", defender: "Defender side" };
const movement = { smooth: "Smooth", recorded: "Recorded spots", routes: "Routes" };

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

/** On or off. A `note` says why it can't be turned on here. */
function Switch({ label, on, turn, note }: { label: string; on: boolean; turn: (on: boolean) => void; note?: string }) {
  const id = useId();
  return (
    <>
      <button type="button" className="settings-switch" role="switch" aria-checked={on} aria-disabled={note ? true : undefined}
        aria-describedby={note ? id : undefined} onClick={() => { if (!note) turn(!on); }}>
        <span>{label}</span><i aria-hidden="true" />
      </button>
      {note && <p id={id} className="settings-note">{note}</p>}
    </>
  );
}

/**
 * The gear's pop-up. Map: how the map looks, saved as the map's look in this browser. Playing: what the timeline shows
 * and how rounds play, saved as the player's settings. Skip the buy phase needs the round's barrier drop, so it says so
 * on a round that doesn't have one. What a coach rarely changes, and the Map key, open from a line each.
 */
export function SettingsMenu({ change, keyList, settings, setSettings, slow, setSlow, dropKnown, noteBar = false }: {
  /** Saves the map's look. Left out when the map is unknown, so there is no map to set up. */
  change?: (value: Appearance) => void;
  /** Where the replay map puts its key, when the Replay is on screen. */
  keyList?: (element: HTMLUListElement | null) => void;
  settings: PlayerSettings; setSettings: (value: PlayerSettings) => void;
  slow: boolean; setSlow: (slow: boolean) => void;
  /** Whether the round on screen has a recorded barrier drop. */
  dropKnown: boolean;
  /** Whether the note bar can be turned on here: on the Replay, for someone who can edit the evaluation. */
  noteBar?: boolean;
}) {
  const value = useContext(AppearanceContext);
  const keyId = useId();
  const set = (part: Partial<Appearance>) => change?.({ ...value, ...part });
  const play = (part: Partial<PlayerSettings>) => setSettings({ ...settings, ...part });
  return (
    <div className="settings">
      {change && <section className="settings-group" aria-labelledby={`${keyId}-map`}>
        <h3 id={`${keyId}-map`}>Map</h3>
        <Choice label="Callouts" options={callouts} value={value.callouts} pick={callouts => set({ callouts })} />
        <Switch label="Player names" on={value.nameplates} turn={nameplates => set({ nameplates })} />
        <Choice label="View from" options={viewFrom} value={value.viewFrom} wide pick={viewFrom => set({ viewFrom })} />
      </section>}
      <section className="settings-group" aria-labelledby={`${keyId}-play`}>
        <h3 id={`${keyId}-play`}>Playing</h3>
        <Switch label="Kills on the bar" on={settings.kills} turn={kills => play({ kills })} />
        <Switch label="Abilities on the bar" on={settings.abilities} turn={abilities => play({ abilities })} />
        <Switch label="Slow motion" on={slow} turn={setSlow} />
        <Switch label="Skip the buy phase" on={settings.skipBuy && dropKnown} turn={skipBuy => play({ skipBuy })}
          note={dropKnown ? undefined : "No barrier drop recorded this round"} />
        <Switch label="Autoplay next round" on={settings.autoNext} turn={autoNext => play({ autoNext })} />
        {/* Also on the player beside the gear, except on phones, where this is the way to it. */}
        {noteBar && <Switch label="Write while you watch" on={settings.noteBar} turn={on => play({ noteBar: on })} />}
      </section>
      {change && (
        <details className="settings-group">
          <summary>More map settings</summary>
          <Choice label="Agent icons" options={icons} value={value.icons} pick={icons => set({ icons })} />
          <Choice label="Icon background" options={iconBackgrounds} value={value.iconBackground}
            pick={iconBackground => set({ iconBackground })} />
          <Choice label="Player movement" options={movement} value={value.movement} wide pick={movement => set({ movement })} />
          {/* Only Smooth estimates a way of travel to point a cone along. */}
          {value.movement === "smooth"
            && <Switch label="Travel cones" on={!!value.travelCones} turn={travelCones => set({ travelCones })} />}
        </details>
      )}
      {keyList && (
        <section className="settings-group settings-key" aria-labelledby={`${keyId}-key`}>
          <details>
            <summary id={`${keyId}-key`}>Map key</summary>
            <ul ref={keyList} />
          </details>
        </section>
      )}
    </div>
  );
}
