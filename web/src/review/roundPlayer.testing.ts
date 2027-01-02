import { fireEvent, screen, within } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";
import { expect } from "vitest";
import { colours, markerTools, sizes } from "./draw/drawings";

type User = ReturnType<typeof userEvent.setup>;

/** The round player's round button, which names the round shown and opens the list of every round. */
export const roundButton = () => screen.getByRole("button", { name: /pick a round$/i });

/** The round chosen, as the round player's round button says it. */
export function expectRound(number: number) {
  expect(roundButton()).toHaveAccessibleName(new RegExp(`^Round ${number}(?: of \\d+)?, pick a round$`));
}

/** Opens the round player's pop-up of every round, as the coach does with its round button. */
export async function openRounds(user: User) {
  if (roundButton().getAttribute("aria-expanded") !== "true") await user.click(roundButton());
  return within(screen.getByRole("dialog", { name: "Rounds" }));
}

/** Picks a round in the pop-up by its full name, for example "Round 13, North". The pop-up closes. */
export async function pickRound(user: User, name: string | RegExp) {
  await user.click((await openRounds(user)).getByRole("radio", { name }));
}

/** Opens the settings pop-up from the gear on the round player. */
export async function openSettings(user: User) {
  const gear = screen.getByRole("button", { name: "Settings" });
  if (gear.getAttribute("aria-expanded") !== "true") await user.click(gear);
  return within(screen.getByRole("dialog", { name: "Settings" }));
}

/** The settings pop-up's Map key, opened without a user, for tests that only read it. */
export function openMapKey() {
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  const key = screen.getByRole("region", { name: "Map key" });
  key.querySelector("details")!.open = true;
  return within(key);
}

/** Chooses a drawing tool, marker, colour or line size on the drawing rail, through its pop-up where it has one. */
export async function chooseDrawing(user: User, name: string) {
  const rail = within(screen.getByRole("toolbar", { name: "Drawing tools" }));
  const pick = async (opener: string | RegExp, group: string) => {
    await user.click(rail.getByRole("button", { name: opener }));
    await user.click(within(screen.getByRole("group", { name: group })).getByRole("button", { name }));
  };
  if ((markerTools as readonly string[]).includes(name)) return pick("Marker", "Markers");
  if (Object.hasOwn(colours, name)) return pick(/^Colour: /, "Colour");
  if (Object.hasOwn(sizes, name)) {
    // Line size goes round its sizes, one a click.
    for (let click = 0; click < 3 && !rail.queryByRole("button", { name: `Line size: ${name}` }); click++) {
      await user.click(rail.getByRole("button", { name: /^Line size: / }));
    }
    return;
  }
  await user.click(rail.getByRole("button", { name }));
}
