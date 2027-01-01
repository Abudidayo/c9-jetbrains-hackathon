import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppearanceContext, defaultAppearance, type Appearance } from "../map/appearance";
import { defaultPlayerSettings, storedPlayerSettings, usePlayerSettings } from "./playerSettings";
import { SettingsMenu } from "./SettingsMenu";

beforeEach(() => localStorage.clear());
afterEach(cleanup);

function Menu({ dropKnown = true, onLook = vi.fn() }: { dropKnown?: boolean; onLook?: (look: Appearance) => void }) {
  const [settings, setSettings] = usePlayerSettings();
  const [look, setLook] = useState<Appearance>(defaultAppearance);
  const [slow, setSlow] = useState(false);
  return (
    <AppearanceContext.Provider value={look}>
      <SettingsMenu change={(next) => { setLook(next); onLook(next); }} settings={settings} setSettings={setSettings}
        slow={slow} setSlow={setSlow} dropKnown={dropKnown} />
    </AppearanceContext.Provider>
  );
}

const switchFor = (name: string) => screen.getByRole("switch", { name });

it("starts with every playing choice on, and remembers what the coach turns off in this browser", async () => {
  const user = userEvent.setup();
  render(<Menu />);
  for (const name of ["Kills on the bar", "Abilities on the bar", "Skip the buy phase", "Play the next round by itself"]) {
    expect(switchFor(name)).toHaveAttribute("aria-checked", "true");
  }
  expect(switchFor("Slow motion")).toHaveAttribute("aria-checked", "false");

  await user.click(switchFor("Kills on the bar"));
  await user.click(switchFor("Play the next round by itself"));
  expect(switchFor("Kills on the bar")).toHaveAttribute("aria-checked", "false");
  expect(storedPlayerSettings()).toEqual({ ...defaultPlayerSettings, kills: false, autoNext: false });

  cleanup();
  render(<Menu />);
  expect(switchFor("Kills on the bar")).toHaveAttribute("aria-checked", "false");
  expect(switchFor("Abilities on the bar")).toHaveAttribute("aria-checked", "true");
});

it("can't skip the buy phase of a round whose barrier drop was not recorded, and says why", async () => {
  const user = userEvent.setup();
  render(<Menu dropKnown={false} />);
  const skip = switchFor("Skip the buy phase");
  expect(skip).toHaveAttribute("aria-checked", "false");
  expect(skip).toHaveAttribute("aria-disabled", "true");
  expect(skip).toHaveAccessibleDescription("This round's barrier drop was not recorded, so its buy phase can't be skipped.");
  await user.click(skip);
  expect(skip).toHaveAttribute("aria-checked", "false");
  // The coach's choice is kept for the rounds that have one.
  expect(storedPlayerSettings().skipBuy).toBe(true);
});

it("reads storage it can't use as the defaults", () => {
  localStorage.setItem("scouter.player", "not json");
  expect(storedPlayerSettings()).toEqual(defaultPlayerSettings);
  localStorage.setItem("scouter.player", JSON.stringify({ kills: "no", abilities: false }));
  expect(storedPlayerSettings()).toEqual({ ...defaultPlayerSettings, abilities: false });
});

it("names the map's places from none to all, and moves along a row with the arrow keys", async () => {
  const user = userEvent.setup();
  const onLook = vi.fn();
  render(<Menu onLook={onLook} />);
  const callouts = within(screen.getByRole("group", { name: "Callouts" }));
  await user.click(callouts.getByRole("button", { name: "None" }));
  expect(onLook).toHaveBeenLastCalledWith(expect.objectContaining({ callouts: "off", areaNames: false }));
  expect(callouts.getByRole("button", { name: "None" })).toHaveAttribute("aria-pressed", "true");
  await user.keyboard("{ArrowRight}");
  expect(callouts.getByRole("button", { name: "Sites" })).toHaveFocus();
  expect(onLook).toHaveBeenLastCalledWith(expect.objectContaining({ callouts: "sites", areaNames: true }));
  await user.keyboard("{ArrowLeft}{ArrowLeft}");
  expect(callouts.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");
});

it("shows only the playing choices when the map is unknown", () => {
  render(<SettingsMenu settings={defaultPlayerSettings} setSettings={vi.fn()} slow={false} setSlow={vi.fn()} dropKnown />);
  expect(screen.queryByRole("heading", { name: "Map" })).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Playing" })).toBeInTheDocument();
});
