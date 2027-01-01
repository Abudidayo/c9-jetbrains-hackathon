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
  installedCatalog: { maps: [], agents: [
    { id: "add6443a-41bd-e414-f6ad-e58d267f4e95", name: "Jett" }, { id: "41fb69c1-4189-7b37-f117-bcaf1e96f1bf", name: "Astra" },
  ] },
  installedImages: {
    "./game-assets/ability/41fb69c1-4189-7b37-f117-bcaf1e96f1bf-passive.png": "/astral-form.png",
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

type Props = Partial<ComponentProps<typeof RoundRoster>>
  & { spike?: RoundFrame["spike"]; alive?: RoundFrame["alive"]; stars?: RoundFrame["stars"] };
function showWith({ spike = { kind: "unknown" }, alive = new Map(), stars, ...props }: Props, ...players: Partial<Player>[]) {
  render(<RoundRoster round={round} teams={[team]} colours={new Map([["a", "coach"]])} seconds={0}
    frame={{ players: players.map((player, i) => ({ ...lark, player_id: `player-${i}`, ...player })), spike, alive, stars }}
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
/** The count beside each picture, only to look at: what is left, "?" when it isn't recorded, "Ready" for an ultimate. */
const badges = (items: HTMLElement[]) => items.map(item => item.querySelector(".review-ability-icon + b")?.textContent);
/** The count a screen reader's words stand for. */
function badgeFor(text: string) {
  if (text.endsWith("not recorded")) return "?";
  if (text.endsWith("used or not bought")) return "0";
  if (text.endsWith(", ready")) return "Ready";
  return /, (\d+) left$/.exec(text)?.[1];
}

it("shows what is left of each ability in the order of its key", () => {
  const items = showAbilities({ blade_storm: 1, tailwind: 0, updraft: 1, cloudburst: 2 });
  expect(said(items)).toEqual(["Cloudburst, 2 left", "Updraft, 1 left", "Tailwind, used or not bought", "Blade Storm, ready"]);
  expect(badges(items)).toEqual(["2", "1", "0", "Ready"]);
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
  expect(badges(items)).toEqual(expected.map(badgeFor));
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
  expect(badges(items)).toEqual(["1", "0", "1", "?"]);
});

// Invented counts of what an invented Astra did with her stars, as the service gives them (`scouter/stars.py`).
type StarUses = NonNullable<RoundFrame["stars"]> extends ReadonlyMap<string, infer Uses> ? Uses : never;
const starUses = (counts: Partial<StarUses>): StarUses => ({
  at: "2030-01-01T12:00:05Z", player_id: "player-0", placed: 3, gravity_well: 1, nova_pulse: 0, nebula_or_dissipate: 1,
  counted_over: "the uses the match data recorded for this player from the round's start to this moment", missing: {},
  ...counts,
});
const astra = (stars: number | null) => ({
  agent: "Astra", abilities: uses({ stars, "nebula-dissipate": 1, "nova-pulse": 1, "gravity-well": 0, "cosmic-divide": 1 }),
});

it("shows recorded Stars inventory and placements even when the agent name is missing", () => {
  showWith({ stars: new Map([["player-0", starUses({ placed: 1 })]]) }, { agent: null, abilities: uses({ stars: 3 }) });
  const item = screen.getByText("1 placed").closest("li")!;
  expect(item.querySelector("b")).toHaveTextContent("3");
  expect(item.querySelector("img")).toHaveAttribute("src", "/astral-form.png");
  expect(item.title).toContain("Stars: 3 left to place.");
  expect(item.title).toContain("1 Gravity Well");
  expect(screen.getByText("Unknown agent")).toBeVisible();
});

it("shows Astra's abilities by name in their keys, then her stars left and how many she placed this round", () => {
  showWith({ stars: new Map([["player-0", starUses({})]]) }, astra(1));
  const items = within(screen.getByRole("list", { name: "Abilities of Lark" })).getAllByRole("listitem");
  const texts = said(items);
  expect(texts.slice(0, 4)).toEqual(["Gravity Well, used or not bought", "Nova Pulse, 1 left", "Nebula / Dissipate, 1 left",
    "Cosmic Divide, ready"]);
  expect(screen.queryByText(/Unknown ability/)).toBeNull();
  // Without its icon installed, the E shows its name's letters, not the slash between them.
  expect(items[2].querySelector(".utility-icon-letters")).toHaveTextContent(/^ND$/);
  const stars = items[4];
  expect(stars.querySelector("img")).toHaveAttribute("src", "/astral-form.png");
  // Every count of stars left shows, 1 too, as the count is the point of the item.
  expect(stars.querySelector("b")).toHaveTextContent("1");
  expect(within(stars).getByText("3 placed")).toBeVisible();
  expect(texts[4]).toContain("Stars: 1 left to place.");
  expect(texts[4]).toContain("So far this round: 3 placed, then 1 Gravity Well, 0 Nova Pulse and 1 Nebula / Dissipate");
  expect(texts[4]).toContain("Nebula and Dissipate are one ability in the match data");
  expect(texts[4]).toContain("Where each star sits isn't recorded, only where Astra stood.");
});

it("shows Astra's star counts it doesn't know as unknown, never as 0", () => {
  const reason = "Not every use was recorded this round, so this count isn't known.";
  showWith({ stars: new Map([["player-0", starUses({ placed: null, missing: { placed: reason } })]]) }, astra(null));
  const stars = within(screen.getByRole("list", { name: "Abilities of Lark" })).getAllByRole("listitem")[4];
  expect(stars.dataset.left).toBe("unknown");
  expect(stars.querySelector("b")).toHaveTextContent("?");
  expect(within(stars).getByText("? placed")).toBeVisible();
  expect(stars.title).toContain("Stars: how many are left to place isn't recorded.");
  expect(stars.title).toContain(`So far this round: ? placed, then 1 Gravity Well`);
  expect(stars.title).toContain(reason);
  cleanup();
  // Before the service has a count for her, nothing is said to have been placed.
  showWith({}, astra(0));
  const none = within(screen.getByRole("list", { name: "Abilities of Lark" })).getAllByRole("listitem")[4];
  expect(none.dataset.left).toBe("false");
  expect(none.querySelector("b")).toHaveTextContent("0");
  expect(within(none).getByText("? placed")).toBeVisible();
  expect(none.title).toContain("What Astra did with her stars this round isn't recorded yet.");
});

it("shows unknown Stars for Astra when neither an inventory count nor a placement was reported", () => {
  const abilities = astra(1).abilities.filter(({ id }) => id !== "stars");
  showWith({}, { agent: "Astra", abilities });
  const item = screen.getByText("? placed").closest("li")!;
  expect(item.querySelector("b")).toHaveTextContent("?");
  expect(item.title).toContain("Stars: how many are left to place isn't recorded.");
});

it("keeps the recorded placements when the latest inventory leaves out the Stars entry", () => {
  const abilities = astra(1).abilities.filter(({ id }) => id !== "stars");
  showWith({ stars: new Map([["player-0", starUses({ placed: 1 })]]) }, { agent: "Astra", abilities });
  const item = screen.getByText("1 placed").closest("li")!;
  expect(item.querySelector("b")).toHaveTextContent("?");
  expect(item.title).toContain("Stars: how many are left to place isn't recorded.");
});

it("counts no team total itself, as the service counts who is alive", () => {
  show({ alive: true }, { alive: false }, { alive: null });
  expect(screen.queryByText(/^[0-9]+ (alive|unknown)/)).toBeNull();
  expect(screen.getByText("Dead")).toBeInTheDocument();
  expect(screen.getByText("status unknown")).toBeVisible();
});

it("counts nobody for a team without players, and says why a side is unknown", () => {
  const north = { id: "b", name: "North", rounds_won: null, missing: {} };
  const unsided = { team_id: "b", side: null, credits: null, loadout_value: null, missing: { side: "No side was recorded." } };
  showWith({ teams: [team, north], round: { ...round, teams: [...round.teams, unsided] } }, {});
  expect(screen.queryByText(/ alive$/)).toBeNull();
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
  expect(fern).toHaveTextContent("FernJettDead");
  expect(fern).not.toHaveTextContent("Vandal");
  expect(fern).toHaveAttribute("data-dead", "true");
  expect(kite).toHaveTextContent("KiteUnknown agent, status unknown");
  expect(kite).not.toHaveTextContent("weapon");
  expect(kite).toHaveAttribute("data-dead", "false");
});

it("shows ability availability without a legend", () => {
  const key = /^Bright: left to use/;
  show({}, { abilities: [] });
  expect(screen.queryByText(key)).not.toBeInTheDocument();
  expect(screen.getByText("Abilities unavailable")).toBeVisible();
  expect(screen.getByText("No abilities recorded")).toBeVisible();
  cleanup();
  show({}, { abilities: uses({ updraft: 1 }) });
  expect(screen.queryByText(key)).toBeNull();
});

it("heads a team with its logo when it has one, and its initials otherwise", () => {
  showWith({}, {});
  expect(screen.getByRole("heading", { level: 3, name: /South/ }).querySelector(".review-monogram")).toHaveTextContent("S");
  cleanup();
  showWith({ teams: [{ ...team, name: "Cloud9" }] }, {});
  const heading = screen.getByRole("heading", { level: 3, name: /Cloud9/ });
  expect(heading.querySelector("img.team-logo")).toHaveAttribute("src", "/logos/cloud9.png");
});

type Count = components["schemas"]["TeamAlive"];
const counted = "the team's players the Replay shows at this moment" as const;
const aliveCount = (players: number, alive: number | null, reason?: string): Count => ({
  at: lark.at, team_id: "a", players, alive, counted_over: counted, missing: reason ? { alive: reason } : {},
});

it("shows the service's count of who is alive at the end of the team's heading, with what it was counted over", () => {
  showWith({ alive: new Map([["a", aliveCount(3, 2)]]) }, {}, {}, { alive: false });
  const heading = screen.getByRole("heading", { level: 3, name: /South/ }).parentElement!;
  const count = heading.querySelector(".review-roster-alive")!;
  expect(count).toHaveTextContent("2 of 3 alive");
  expect(count).toHaveAttribute("title", "2 of 3 players shown alive at this moment");
  expect(within(heading).getByText("2 of 3 players shown alive at this moment")).toHaveClass("sr-only");
});

it("shows a count it doesn't know as unknown with the reason, never as a number", () => {
  const reason = "The record doesn't say whether one of these players was alive.";
  showWith({ alive: new Map([["a", aliveCount(1, null, reason)]]) }, { alive: null });
  const count = document.querySelector(".review-roster-alive")!;
  expect(count).toHaveTextContent("? of 1 alive");
  expect(count).toHaveAttribute("title", `Not known how many of 1 player shown are alive at this moment. ${reason}`);
  expect(count.querySelector("[aria-hidden]")).toHaveTextContent(/^\? of 1 alive$/);
});

it("leaves the count out for a team with no count yet, no player shown, or while the round loads", () => {
  showWith({ alive: new Map([["a", aliveCount(0, 0)]]) });
  expect(document.querySelector(".review-roster-alive")).toBeNull();
  cleanup();
  showWith({ alive: new Map() }, {});
  expect(document.querySelector(".review-roster-alive")).toBeNull();
  cleanup();
  showWith({ alive: new Map([["a", aliveCount(1, 1)]]), loading: true }, {});
  expect(document.querySelector(".review-roster-alive")).toBeNull();
});

it("shows a living player's health as last reported, unknown health as unknown, and none for a dead player", () => {
  show(
    { name: "Lark", health: 72 },
    { name: "Fern", health: null, missing: { health: "The player's health was not recorded." } },
    { name: "Kite", health: 0, alive: false },
    { name: "Wren", health: 100, alive: null },
  );
  const rows = within(screen.getByRole("list", { name: "South players" })).getAllByRole("listitem")
    .filter(item => item.classList.contains("review-roster-player"));
  const health = rows.map(row => row.querySelector(".review-roster-health"));
  expect(health[0]).toHaveTextContent("72 HP");
  expect(health[0]).toHaveAttribute("title", expect.stringContaining("last value reported"));
  expect(health[0]).toHaveAttribute("title", expect.stringContaining("not estimated"));
  // Unknown health is never shown as 0.
  expect(health[1]).toHaveTextContent("HP unknown");
  expect(health[1]).toHaveAttribute("title", "The player's health was not recorded.");
  // A dead player shows no health, only that they are dead, and an empty ring.
  expect(health[2]).toHaveTextContent(/^Dead$/);
  expect(rows[2]).not.toHaveTextContent("HP");
  // A player whose status is unknown still shows the health last reported.
  expect(health[3]).toHaveTextContent("100 HP");
});

// Ability timers (D-061), as the service works them out. The rules, patch and times are invented.
const rule = { patch: "12.00", name: "Invented", rule_from_patch: "12.00", rule_to_patch: null, sources: [], missing: {} };
const span = { estimated: true as const, due: 0, missing: {} };
function showTimers(abilities: components["schemas"]["AbilityStates"], seconds: number,
  counts: Record<string, number | null>, agent = "Jett") {
  render(<RoundRoster round={round} teams={[team]} colours={new Map([["a", "coach"]])} seconds={seconds}
    frame={{ players: [{ ...lark, agent, abilities: uses(counts) }], spike: { kind: "unknown" }, alive: new Map() }}
    hasSamples loading={false} abilities={abilities} />);
  return within(screen.getByRole("list", { name: "Abilities of Lark" })).getAllByRole("listitem");
}
const notes = (items: HTMLElement[]) => items.map(item => item.querySelector(".review-ability-note")?.textContent);
const states = (parts: Partial<components["schemas"]["AbilityStates"]>) =>
  ({ patch: "12.00", rules_cover: "10.00 to 13.05", charges: [], fuel: [], ultimates: [], missing: {}, ...parts });

it("counts down to a charge coming back, with a ring and the rule it was worked out from", () => {
  const items = showTimers(states({ charges: [{
    player_id: "lark", ability_id: "cloudburst", kind: "cooldown", seconds: 40, kills: null, max_charges: 2,
    duration_seconds: null, rule, active: [], missing: {},
    spans: [{ ...span, from_at: "2030-01-01T12:00:02Z", status: "recharging", charges: 1, used_at: "2030-01-01T12:00:02Z",
      back_at: "2030-01-01T12:00:42Z" }],
  }] }), 5, { cloudburst: 1 });
  expect(notes(items)[0]).toBe("37s");
  expect(items[0].querySelector(".review-ability-ring")).not.toBeNull();
  expect(items[0].title).toBe("Cloudburst, 1 left. About 37s until Cloudburst's 2nd charge comes back. A charge comes "
    + "back 40s after it was used on patch 12.00. Worked out from when it was used or last came back, at 0:02.");
  expect(said(items)[0]).toBe(items[0].title);
});

it("says how many more kills bring an ability back, and draws a full ring once the rule says it is back", () => {
  const timer = {
    player_id: "lark", ability_id: "tailwind", kind: "kills" as const, seconds: null, kills: 2, max_charges: 1,
    duration_seconds: null, rule, active: [], missing: {},
    spans: [
      { ...span, from_at: "2030-01-01T12:00:01Z", status: "recharging" as const, charges: 0, used_at: "2030-01-01T12:00:01Z", kills_needed: 1 },
      { ...span, from_at: "2030-01-01T12:00:06Z", status: "due" as const, charges: 0, due: 1 },
    ],
  };
  let items = showTimers(states({ charges: [timer] }), 3, { tailwind: 0 });
  expect(notes(items)[2]).toBe("1 more kill");
  expect(items[2].title).toContain("Tailwind comes back after 1 more kill. It comes back every 2 kills on patch 12.00.");
  cleanup();
  items = showTimers(states({ charges: [timer] }), 7, { tailwind: 0 });
  expect(notes(items)[2]).toBeUndefined();
  expect(items[2].querySelector(".review-ability-ring circle[data-done]")).toHaveAttribute("stroke-dasharray", "100 100");
  expect(items[2].title).toContain("Tailwind should be back by now: it comes back every 2 kills on patch 12.00. "
    + "The records don't show it yet.");
});

it("shows the least fuel left as a slim bar, and fuel it can't tell as not known", () => {
  // An invented fuel rule for two of Jett's abilities, as the test's installed game data names only hers.
  const timer = (ability_id: string) => ({
    player_id: "lark", ability_id, pool: ["cloudburst", "updraft"], capacity: 100, rule, missing: {},
    spans: [
      { ...span, from_at: "2030-01-01T12:00:00Z", status: "full" as const, fuel_at_least: 100, per_second: 0, on: [] },
      { ...span, from_at: "2030-01-01T12:00:02Z", status: "draining" as const, fuel_at_least: 100, per_second: -10,
        on: ["cloudburst"], used_at: "2030-01-01T12:00:02Z" },
      { ...span, from_at: "2030-01-01T12:00:12Z", status: "holding" as const, fuel_at_least: 0, per_second: 0, on: [] },
    ],
  });
  const pool = states({ fuel: [timer("cloudburst"), timer("updraft")] });
  let items = showTimers(pool, 6, { cloudburst: 0, updraft: 1 });
  expect(items[0].querySelector(".review-ability-fuel > span")).toHaveStyle({ width: "60%" });
  expect(items[0].title).toContain("At least about 60% fuel left for Cloudburst. It shares its fuel with Updraft. "
    + "The records show when it was turned on, at 0:02, not when it was turned off");
  cleanup();
  items = showTimers(pool, 13, { cloudburst: 0, updraft: 1 });
  expect(items[1].querySelector(".review-ability-fuel")).toHaveAttribute("data-unknown", "true");
  expect(items[1].querySelector(".review-ability-fuel > span")).toBeNull();
  expect(items[1].title).toContain("Fuel left for Updraft isn't known. If it stayed on, the fuel ran out at 0:12");
});

// The ultimate's points stand in for its count beside the picture, not under it.
const ultimateCount = (items: HTMLElement[]) => badges(items).at(-1);

it("shows ultimate points of the points the patch needs, ready as recorded, and unknown points as unknown", () => {
  const ultimate = (points: number | null, ready: boolean | null, needed: number | null,
    from: "this game" | "rules" | null = needed ? "rules" : null) => states({ ultimates: [{
    player_id: "lark", ability_id: "blade_storm", points_needed: needed, points_needed_from: from,
    rule: needed ? rule : null, missing: {},
    spans: [{ from_at: "2030-01-01T12:00:00Z", time_recorded: true, points, ready, missing: {} }],
  }] });
  let items = showTimers(ultimate(5, false, 8), 1, { blade_storm: 0 });
  expect(ultimateCount(items)).toBe("5/8");
  expect(items.at(-1)!.title).toBe("Blade Storm, not ready. Ultimate points: 5, as recorded. "
    + "It needs 8 points on patch 12.00.");
  cleanup();
  items = showTimers(ultimate(7, false, 7, "this game"), 1, { blade_storm: 0 });
  expect(ultimateCount(items)).toBe("7/7");
  expect(items.at(-1)!.title).toContain("It needs 7 points, as it was ready at that many in this game.");
  cleanup();
  expect(ultimateCount(showTimers(ultimate(8, true, 8), 1, { blade_storm: 1 }))).toBe("Ready");
  cleanup();
  items = showTimers(ultimate(null, false, null), 1, { blade_storm: 0 });
  expect(ultimateCount(items)).toBe("?");
  expect(items.at(-1)!.title).toBe("Blade Storm, not ready. The records don't give the ultimate points. "
    + "The points it needs aren't known for this game's patch.");
  // Never "0" for points that weren't recorded.
  expect(items.at(-1)).not.toHaveTextContent(/\b0\b/);
});

it("says when the rules don't know how an ability comes back on the game's patch", () => {
  const items = showTimers(states({ patch: "9.00", charges: [{
    player_id: "lark", ability_id: "cloudburst", kind: "unknown", rule: null, spans: [], active: [], missing: {},
  }] }), 1, { cloudburst: 1 });
  expect(notes(items)[0]).toBeUndefined();
  expect(items[0].title).toBe("Cloudburst, 1 left. How Cloudburst comes back isn't known for this game's patch.");
});
