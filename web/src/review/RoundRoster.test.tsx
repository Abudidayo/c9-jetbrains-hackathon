import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { components } from "../api/schema";
import { abilityInfo } from "../map/abilities";
import type { RoundFrame } from "../map/frame";
import { RoundRoster } from "./RoundRoster";

// Invented installed game data from before ability names were installed: it names Jett, by the ID the bundled catalog
// uses, but has no abilities for her. Her portrait and one of her ability pictures are installed.
vi.mock(import("../map/installedAssets"), () => ({
  installedCatalog: { maps: [], agents: [{ id: "add6443a-41bd-e414-f6ad-e58d267f4e95", name: "Jett" }] },
  installedImages: {
    "./game-assets/ability/add6443a-41bd-e414-f6ad-e58d267f4e95-ability1.png": "/updraft.png",
    "./game-assets/portrait/add6443a-41bd-e414-f6ad-e58d267f4e95.png": "/jett.png",
  },
}));

// A real team's logo, installed.
vi.mock(import("../teams/installedLogos"), () => ({ installedTeamLogos: { "188": "/logos/cloud9.png" } }));

afterEach(cleanup);

// An invented round with invented players.
type Player = components["schemas"]["PlayerSample"];
const team: components["schemas"]["Team"] = { id: "a", name: "South", rounds_won: null, missing: {} };
const round: components["schemas"]["Round"] = {
  number: 1, started_at: "2030-01-01T12:00:00Z", ended_at: "2030-01-01T12:00:10Z", end_reason: null,
  winner_team_id: null, score_after: null, missing: {},
  teams: [{ team_id: "a", side: "attacker", credits: null, loadout_value: null, missing: {} }],
};
const lark: Player = {
  player_id: "lark", name: "Lark", agent: "Jett", team_id: "a", position: null, at: "2030-01-01T12:00:00Z",
  previous_event_at: null, alive: true, weapon: "Vandal", abilities: null, missing: {},
};
const uses = (counts: Record<string, number | null>) => Object.entries(counts)
  .map(([id, charges]) => ({ id, charges, missing: {} }));

type Props = Partial<ComponentProps<typeof RoundRoster>> & { spike?: RoundFrame["spike"] };
function showWith({ spike = { kind: "unknown" }, ...props }: Props, ...players: Partial<Player>[]) {
  render(<RoundRoster round={round} teams={[team]} colours={new Map([["a", "coach"]])} seconds={0} duration={10}
    frame={{ players: players.map((player, i) => ({ ...lark, player_id: `player-${i}`, ...player })), spike }}
    hasSamples loading={false} {...props} />);
}
const show = (...players: Partial<Player>[]) => showWith({}, ...players);

function showAbilities(counts: Record<string, number | null>, agent: string | null = "Jett") {
  show({ agent, abilities: uses(counts) });
  return within(screen.getByRole("list", { name: "Abilities of Lark" })).getAllByRole("listitem");
}
/** What a screen reader says, which is also what the mouse shows. The number on the picture is only to look at. */
function said(items: HTMLElement[]) {
  const texts = items.map(item => item.querySelector(".sr-only")?.textContent);
  expect(items.map(item => item.title)).toEqual(texts);
  return texts;
}
const badges = (items: HTMLElement[]) => items.map(item => item.querySelector("[aria-hidden] + b, img + b")?.textContent);

it("shows what is left of each ability in the order of its key", () => {
  const items = showAbilities({ blade_storm: 1, tailwind: 0, updraft: 1, cloudburst: 2 });
  expect(said(items)).toEqual(["Cloudburst, 2 left", "Updraft, 1 left", "Tailwind, used or not bought", "Blade Storm, ready"]);
  expect(badges(items)).toEqual(["2", undefined, undefined, undefined]);
  expect(items.map(item => item.dataset.left)).toEqual(["true", "true", "false", "true"]);
  expect(items.map(item => item.dataset.ultimate)).toEqual([undefined, undefined, undefined, "true"]);
  // The installed picture, or letters until it is installed.
  expect(items[1].querySelector("img")).toHaveAttribute("src", "/updraft.png");
  expect(items[3]).toHaveTextContent(/^BS/);
});

// An ultimate isn't bought, so without a use left it isn't ready.
it.each([[0, "not ready"], [1, "ready"], [2, "2 left"]])("says of an ultimate with %i uses left: %s", (uses, text) => {
  expect(said(showAbilities({ ultimate: uses })).at(-1)).toBe(`Blade Storm, ${text}`);
});

it("names an ability from the bundled catalog when the installed game data has none, as Utility does", () => {
  expect(abilityInfo("Jett", "cloudburst").name).toBe("Cloudburst");
  expect(said(showAbilities({ cloudburst: 2 }))[0]).toBe("Cloudburst, 2 left");
});

it.each([
  ["some, by name", { tailwind: 1 },
    ["Cloudburst, not recorded", "Updraft, not recorded", "Tailwind, 1 left", "Blade Storm, not recorded"]],
  ["some, by slot", { ability2: 1, Ultimate: 1 },
    ["Cloudburst, not recorded", "Updraft, not recorded", "Tailwind, 1 left", "Blade Storm, ready"]],
  ["a count it can't give", { grenade: null, updraft: 1, tailwind: 1, blade_storm: 1 },
    ["Cloudburst, not recorded", "Updraft, 1 left", "Tailwind, 1 left", "Blade Storm, ready"]],
  // Two records of one key that don't agree.
  ["one key twice", { ability2: 1, tailwind: 0, cloudburst: 1, grenade: 1, updraft: 1, ultimate: 1 },
    ["Cloudburst, 1 left", "Updraft, 1 left", "Tailwind, not recorded", "Blade Storm, ready"]],
  // The unknown ability could be any of the others, so the two that are missing have no name either.
  ["one the catalog doesn't have", { mystery: 1, cloudburst: 1 },
    ["Cloudburst, 1 left", "Unknown ability, 1 left", "Unknown ability, not recorded", "Unknown ability, not recorded"]],
  ["one the catalog doesn't have and all the others", { mystery: 1, cloudburst: 1, updraft: 0, blade_storm: 1 },
    ["Cloudburst, 1 left", "Updraft, used or not bought", "Unknown ability, 1 left", "Blade Storm, ready"]],
])("marks an ability the match data leaves out instead of showing it as used, when it has %s", (_, counts, expected) => {
  const items = showAbilities(counts);
  expect(said(items)).toEqual(expected);
  expect(badges(items)).toEqual(expected.map(text => text.endsWith("not recorded") ? "?" : undefined));
  expect(items.map(item => item.dataset.left === "unknown")).toEqual(expected.map(text => text.endsWith("not recorded")));
});

it("names an unknown agent's abilities by their keys, and puts those it can't name in the free places", () => {
  expect(said(showAbilities({ constructor: 1, ultimate: 1, "ability-1": 0, Grenade: 3 }, null)))
    .toEqual(["C ability, 3 left", "Q ability, used or not bought", "Unknown ability, 1 left", "Ultimate, ready"]);
});

it("puts a passive ability, and unknown ones without a free place, after the four keys", () => {
  expect(said(showAbilities({ drift: 1, blade_storm: 1, tailwind: 0, updraft: 1, cloudburst: 2 })))
    .toEqual(["Cloudburst, 2 left", "Updraft, 1 left", "Tailwind, used or not bought", "Blade Storm, ready", "Drift, 1 left"]);
  cleanup();
  expect(said(showAbilities({ first: 1, second: 2, third: 3, fourth: 4, fifth: 5 }, null)))
    .toEqual([1, 2, 3, 4, 5].map(left => `Unknown ability, ${left} left`));
});

it.each([null, "Nobody"])("marks the key that the match data leaves out when the agent is %s", agent => {
  const items = showAbilities({ ability2: 1, grenade: 1, ability1: 0 }, agent);
  expect(said(items)).toEqual(["C ability, 1 left", "Q ability, used or not bought", "E ability, 1 left", "Ultimate, not recorded"]);
  expect(badges(items)).toEqual([undefined, undefined, undefined, "?"]);
});

it.each([
  ["3 alive", [true, false, true, true, false]],
  ["0 alive", [false, false]],
  ["2 alive, 1 unknown", [true, null, true, false]],
  ["0 alive, 2 unknown", [null, false, null]],
  // Nobody's status is known, so it doesn't say that 0 are alive.
  ["2 unknown", [null, null]],
])("counts who is alive: %s", (text, statuses) => {
  show(...statuses.map(alive => ({ alive })));
  expect(screen.getByText(/alive$|unknown$/, { selector: ".review-roster-team-head > span" }).textContent).toBe(text);
});

it("counts nobody for a team without players, and says why a side is unknown", () => {
  const north = { id: "b", name: "North", rounds_won: null, missing: {} };
  const unsided = { team_id: "b", side: null, credits: null, loadout_value: null, missing: { side: "No side was recorded." } };
  showWith({ teams: [team, north], round: { ...round, teams: [...round.teams, unsided] } }, {});
  expect(screen.getAllByText(/ alive$/).map(count => count.textContent)).toEqual(["1 alive"]);
  expect(screen.getByTitle("No side was recorded.")).toHaveTextContent("Side unknown");
});

it("lights the row of the player with the spike until they die", () => {
  const spike = { kind: "carried", playerId: "player-1" } as const;
  showWith({ spike }, { name: "Fern" }, { name: "Kite" });
  const [fern, kite] = screen.getAllByRole("listitem");
  expect(within(kite).getByRole("img", { name: "Has the spike" })).toBeVisible();
  expect(kite).toHaveAttribute("data-carrier");
  expect(fern).not.toHaveAttribute("data-carrier");
  cleanup();
  showWith({ spike }, { name: "Fern" }, { name: "Kite", alive: false });
  expect(screen.queryByRole("img", { name: "Has the spike" })).not.toBeInTheDocument();
});

it("shows letters in place of a portrait that is missing or doesn't load", () => {
  show({}, { agent: "Sage" }, { agent: null });
  const [jett, sage, nobody] = screen.getAllByRole("listitem").map(row => row.querySelector(".review-roster-portrait")!);
  expect(sage).toHaveTextContent(/^Sa$/);
  expect(nobody).toHaveTextContent(/^\?$/);
  expect(jett.querySelector("img")).toHaveAttribute("src", "/jett.png");
  fireEvent.error(jett.querySelector("img")!);
  expect(jett).toHaveTextContent(/^Je$/);
});

it("says when there is nobody to show, but not while the round loads", () => {
  showWith({});
  expect(screen.getByText("No player details yet.")).toBeVisible();
  cleanup();
  showWith({ hasSamples: false });
  expect(screen.getByText("Player details unavailable.")).toBeVisible();
  cleanup();
  showWith({ loading: true });
  expect(screen.queryByText(/^(No player|Player) details/)).not.toBeInTheDocument();
});

// The row names the agent only, as on the prototype, so the weapon is not part of it.
it("gives each player's agent, and says who is dead or of unknown status", () => {
  show({ name: "Fern", alive: false }, { name: "Kite", alive: null, weapon: null, agent: null });
  const [fern, kite] = screen.getAllByRole("listitem");
  expect(fern).toHaveTextContent("Fern DeadJett");
  expect(fern).not.toHaveTextContent("Vandal");
  expect(fern).toHaveAttribute("data-dead", "true");
  expect(kite).toHaveTextContent("Kite Unknown agent, status unknown");
  expect(kite).not.toHaveTextContent("weapon");
  expect(kite).toHaveAttribute("data-dead", "false");
});

it("explains the abilities only when there are some", () => {
  const key = /^Bright: left to use/;
  show({}, { abilities: [] });
  expect(screen.queryByText(key)).not.toBeInTheDocument();
  expect(screen.getByText("Abilities unavailable")).toBeVisible();
  expect(screen.getByText("No abilities recorded")).toBeVisible();
  cleanup();
  show({}, { abilities: uses({ updraft: 1 }) });
  expect(screen.getByText(key)).toHaveTextContent("Faded with ?: not recorded.");
});

it("heads a team with its logo when it has one, and its initials otherwise", () => {
  showWith({}, {});
  expect(screen.getByRole("heading", { level: 3, name: /South/ }).querySelector(".review-monogram")).toHaveTextContent("S");
  cleanup();
  showWith({ teams: [{ ...team, name: "Cloud9" }] }, {});
  const heading = screen.getByRole("heading", { level: 3, name: /Cloud9/ });
  expect(heading.querySelector("img.team-logo")).toHaveAttribute("src", "/logos/cloud9.png");
});
