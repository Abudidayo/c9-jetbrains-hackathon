import { useContext, useEffect, useId, useRef, useState } from "react";
import { AppearanceContext } from "../map/appearance";
import type { Appearance } from "../map/appearance";
import "./appearance.css";

const icons = { small: "Small", medium: "Medium", large: "Large" };
const iconBackgrounds = { none: "None", light: "Light", solid: "Solid" };
const viewFrom = { attacker: "Attacker side", defender: "Defender side" };
const movement = { smooth: "Smooth", recorded: "Recorded spots", routes: "Routes" };

function Choice<T extends string>({ label, options, value, pick, wide = false }: {
  label: string; options: Record<T, string>; value: T; pick: (value: T) => void; wide?: boolean;
}) {
  const id = useId();
  return (
    <div className="appearance-row" data-wide={wide || undefined}>
      <span id={id}>{label}</span>
      <span className="appearance-choice" role="group" aria-labelledby={id}>
        {(Object.keys(options) as T[]).map(option =>
          <button key={option} type="button" aria-pressed={option === value} onClick={() => pick(option)}>{options[option]}</button>)}
      </span>
    </div>
  );
}

function Switch({ label, on, turn }: { label: string; on: boolean; turn: (on: boolean) => void }) {
  const id = useId();
  return (
    <div className="appearance-row">
      <span id={id}>{label}</span>
      <button type="button" className="appearance-switch" role="switch" aria-checked={on} aria-labelledby={id}
        onClick={() => turn(!on)} />
    </div>
  );
}

/** How the map looks: a button in the map's top-left corner that opens the settings below it. With `keyList`, a short
 *  Map key at the bottom holds what the map's marks mean and what it estimates, which the map fills in. */
export function AppearanceMenu({ change, keyList }: {
  change: (value: Appearance) => void;
  keyList?: (element: HTMLUListElement | null) => void;
}) {
  const value = useContext(AppearanceContext);
  const keyId = useId();
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const set = (part: Partial<Appearance>) => change({ ...value, ...part });

  function close() {
    setOpen(false);
    toggle.current?.focus();
  }

  // A click outside closes it and still does what it was for. Moving the keyboard focus out of it closes it too.
  useEffect(() => {
    if (!open) return;
    panel.current?.focus();
    const onOutside = (event: Event) => {
      if (!menu.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onOutside, true);
    document.addEventListener("focusin", onOutside, true);
    return () => {
      document.removeEventListener("pointerdown", onOutside, true);
      document.removeEventListener("focusin", onOutside, true);
    };
  }, [open]);

  return (
    <div ref={menu} className="appearance" onKeyDown={event => event.key === "Escape" && close()}>
      <button ref={toggle} type="button" className="appearance-toggle" aria-label="Appearance" title={open ? undefined : "Appearance"}
        aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        <svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
          <path d="M3 6h8M15 6h2M3 14h2M9 14h8" /><circle cx="13" cy="6" r="2" /><circle cx="7" cy="14" r="2" />
        </svg>
      </button>
      {open && <div ref={panel} className="appearance-panel" role="dialog" aria-label="Appearance" tabIndex={-1}>
        <div className="appearance-head">
          <b>Appearance</b>
          <button type="button" aria-label="Close" onClick={close}>
            <svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M5 5l10 10M15 5L5 15" />
            </svg>
          </button>
        </div>
        <Choice label="Agent icons" options={icons} value={value.icons} pick={icons => set({ icons })} />
        <Choice label="Icon background" options={iconBackgrounds} value={value.iconBackground}
          pick={iconBackground => set({ iconBackground })} />
        <Switch label="Nameplates" on={value.nameplates} turn={nameplates => set({ nameplates })} />
        <Switch label="Area names" on={value.areaNames} turn={areaNames => set({ areaNames })} />
        <Choice label="Player movement" options={movement} value={value.movement} wide
          pick={movement => set({ movement })} />
        {/* Only Smooth estimates a way of travel to point a cone along. */}
        {value.movement === "smooth"
          && <Switch label="Travel cones" on={!!value.travelCones} turn={travelCones => set({ travelCones })} />}
        <Choice label="View from" options={viewFrom} value={value.viewFrom} pick={viewFrom => set({ viewFrom })} wide />
        {keyList && <section className="appearance-key" aria-labelledby={keyId}>
          <h3 id={keyId}>Map key</h3>
          <ul ref={keyList} />
        </section>}
      </div>}
    </div>
  );
}
