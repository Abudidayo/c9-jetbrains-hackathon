import "@testing-library/jest-dom/vitest";
import { cleanup, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import type { Answer } from "../../api/client";
import type { Mark } from "../homie/HomieMarks";
import { HomieAnswer } from "./HomieAnswer";
import { homieState } from "./homieState";

afterEach(cleanup);

type Fact = NonNullable<Answer["claims"]>[number];

// Invented facts of an invented game.
const tick = (round_number: number, found: boolean, seconds: number | null = null, game_id = "open") =>
  ({ game_id, round_number, found, seconds, missing: {} });
const ring: Mark[] = [
  { shows: "place", kind: "Circle", points: [{ x: -2344.1, y: -7548.5 }, { x: -1444.1, y: -7548.5 }] },
  { shows: "place", kind: "Text", points: [{ x: -2344.1, y: -7548.5 }], label: "B Site" },
];
const plan: Mark[] = [{ shows: "plan", kind: "Arrow", points: [{ x: 0, y: 0 }, { x: 500, y: 500 }] }];
const duel = { kind: "duel", row_player_id: "one", col_player_id: "two", moment: null } as const;
const fact = (changes: Partial<Fact> = {}): Fact => ({
  text: "South were recorded in B Site in 1 of 2 defense rounds.", rounds: [], tool: "position_heat", opens_in: "Heatmap",
  filters: {}, counted_over: "South on defense", not_counted: [], count: 1, out_of: 2,
  ticks: [tick(3, true, 41.5), tick(4, false)], view: null, marks: ring, missing: {}, ...changes,
});
const chat = (text: string, changes: Partial<Fact> = {}) => fact({ text, marks: [], opens_in: "chat", ...changes });

function show(answer: Partial<Answer>, props: Partial<Parameters<typeof HomieAnswer>[0]> = {}) {
  const calls = { openRound: vi.fn(), openView: vi.fn(), ask: vi.fn(), askAgain: vi.fn() };
  render(<HomieAnswer answer={{ status: "answered", left_out: false, ...answer }} gameId="open" mapName="Ascent"
    busy={false} choice={{}} {...calls} {...props} />, { wrapper: MemoryRouter });
  return { ...calls, user: userEvent.setup() };
}

it("shows a fact with its piece of the map, a tick for each round, its count's rounds and its panel", async () => {
  const { user, openRound, openView } = show({ claims: [fact({ view: duel, not_counted: ["Left out round 5: side not recorded."] })] });
  const drawn = document.querySelector(".ask-crop")!;
  expect(drawn.querySelectorAll("[data-drawing]")).toHaveLength(1);
  // Only a part of the map, with the whole ring in it.
  const [, , width] = drawn.querySelector(".map-board")!.getAttribute("viewBox")!.split(" ").map(Number);
  expect(width).toBeLessThan(400);
  expect(screen.getByText("Counted over 2 rounds: South on defense.")).toBeVisible();
  expect(screen.getByText("Left out round 5: side not recorded.")).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Round 3: yes" }));
  await user.click(screen.getByRole("button", { name: "Round 4: no" }));
  expect(openRound.mock.calls).toEqual([[3, 41.5], [4, null]]);
  await user.click(screen.getByRole("button", { name: "Open in Heatmap" }));
  expect(openView).toHaveBeenCalledExactlyOnceWith(duel);
});

it("links another game's rounds to that game's review, apart from this game's, and a fact with no panel to none", async () => {
  const other = "invented:earlier#one/two";
  const { user, openRound } = show({ claims: [fact({
    ticks: [tick(3, true, 41.5), tick(4, false), tick(3, true, 12.25, other), tick(5, false, null, other)],
  })] });
  expect(screen.getAllByRole("button").map(button => button.getAttribute("aria-label"))).toEqual(["Round 3: yes", "Round 4: no"]);
  const three = screen.getByRole("link", { name: "Round 3: yes, in another game" });
  expect(three).toHaveAttribute("href", "/library/games/invented%3Aearlier%23one%2Ftwo?round=3&seconds=12.25");
  // With no recorded moment the round opens at its start.
  const five = screen.getByRole("link", { name: "Round 5: no, in another game" });
  expect(five).toHaveAttribute("href", "/library/games/invented%3Aearlier%23one%2Ftwo?round=5");
  expect(screen.getAllByRole("listitem").filter(item => item.hasAttribute("data-next-game"))).toEqual([three.closest("li")]);

  await user.click(three);
  await user.click(five);
  expect(openRound.mock.calls).toEqual([[3, 12.25, other], [5, null, other]]);
  // The browser opens a new tab itself, and this game stays as it is.
  const newTab = createEvent.click(three, { metaKey: true });
  fireEvent(three, newTab);
  expect(newTab.defaultPrevented).toBe(false);
  expect(openRound).toHaveBeenCalledTimes(2);
  // Its words alone read as this game's, so the rounds counted say whose they are.
  expect(screen.getByText("Counted over 2 rounds in 2 games: South on defense.")).toBeVisible();
  cleanup();
  show({ claims: [fact({ ticks: [tick(3, true, 12.25, other)] })] });
  expect(screen.getByText("Counted over 2 rounds in another game: South on defense.")).toBeVisible();
});

it("says an ability's arrows are where the player stood, and how many of its uses are drawn", () => {
  const use = (x: number): Mark => ({ shows: "cast", kind: "Arrow", points: [{ x, y: 0 }, { x, y: 500 }] });
  const name: Mark = { shows: "cast", kind: "Text", points: [{ x: 0, y: 0 }], label: "One: Turret" };
  show({ claims: [fact({ marks: [use(0), use(900), name] }), fact()] });
  expect(screen.getAllByText(/not where it landed/).map(({ textContent }) => textContent))
    .toEqual(["Drawn here: 2 uses, each from where the player stood, not where it landed."]);
});

it("tells a fact with nothing to draw in the chat, with only the rounds it happened in", () => {
  show({ claims: [chat("One got a kill in 1 of 2 rounds."), chat("Two got a kill in 0 of 2 rounds.", {
    count: 0, ticks: [tick(3, false), tick(4, false)],
  })] });
  expect(document.querySelector(".ask-crop")).toBeNull();
  const [one, two] = screen.getAllByRole("list", { name: /^Rounds/ });
  expect(within(one).getAllByRole("button").map(button => button.getAttribute("aria-label"))).toEqual(["Round 3: yes"]);
  // A count of none still opens the rounds that were looked at.
  expect(within(two).getAllByRole("button")).toHaveLength(2);
  // Lines counted over the same rounds say so once.
  expect(screen.getAllByText("Counted over 2 rounds: South on defense.")).toHaveLength(1);
});

it("shows options with the rounds behind the facts, and Show on map only for a plan that can be drawn", async () => {
  const options = [
    { agent: "Fade", ability: "Haunt", text: "Haunt can reveal players on site.", plan },
    { agent: "Raze", ability: "Boom Bot", text: "Boom Bot can chase an enemy it finds.", plan: [] },
  ];
  show({ claims: [fact()], options });
  expect(screen.queryByRole("button", { name: /Show on map/ })).not.toBeInTheDocument();
  expect(screen.getByText("Options, not predictions. Based on 2 rounds in this game: South on defense.")).toBeVisible();
  cleanup();

  const showOnMap = vi.fn();
  const { user } = show({ claims: [fact()], options }, { showOnMap });
  await user.click(screen.getByRole("button", { name: /Show on map/ }));
  expect(showOnMap).toHaveBeenCalledExactlyOnceWith(plan);
  cleanup();

  show({ claims: [fact({ ticks: [tick(3, true), tick(3, true, null, "earlier")] })], options });
  expect(screen.getByText("Options, not predictions. Based on 2 rounds in 2 games: South on defense.")).toBeVisible();
  cleanup();

  // Every fact counts, and a round behind two of them only once.
  show({ claims: [fact(), fact({ counted_over: "South", ticks: [tick(4, true), tick(5, false)] })], options });
  expect(screen.getByText("Options, not predictions. Based on 3 rounds in this game.")).toBeVisible();
});

it("waits with the options and notes until every fact is shown", () => {
  const answer = {
    claims: [chat("First."), chat("Second.")], notes: ["Small sample: 2 rounds."], left_out: true,
    options: [{ agent: "Fade", ability: "Haunt", text: "Haunt can reveal players on site.", plan }],
  };
  show(answer, { revealed: 1 });
  expect(screen.getByText("First.")).toBeVisible();
  for (const later of ["Second.", "Small sample: 2 rounds.", "Options to try"]) {
    expect(screen.queryByText(later)).not.toBeInTheDocument();
  }
  cleanup();
  show(answer);
  expect(screen.getByText("Small sample: 2 rounds.")).toBeVisible();
  expect(screen.getByText("Part of the answer didn't match the counted rounds, so it was left out.")).toBeVisible();
  expect(screen.getByRole("heading", { name: "Options to try" })).toBeVisible();
});

it("says beside a no-answer why no round could be counted", () => {
  const why = "Plants at B Site - South on attack: no round could be counted. Left out round 1: the plant wasn't recorded.";
  show({ status: "no_answer", message: "I couldn't find an answer in this game.", notes: [why] });
  expect(screen.getByText("I couldn't find an answer in this game.")).toBeVisible();
  expect(screen.getByText(why)).toBeVisible();
});

it("says why there is no full answer, and asks the question offered instead", async () => {
  const instead = "Where were South recorded before the plant?";
  const { user, ask } = show({ status: "not_in_data", message: "This isn't in the data.", item: "Video", ask_instead: instead });
  expect(screen.getByText("This isn't in the data. Not recorded: Video.")).toBeVisible();
  await user.click(screen.getByRole("button", { name: instead }));
  expect(ask).toHaveBeenCalledExactlyOnceWith(instead);
  cleanup();

  show({ status: "ran_out", message: "I ran out of time.", claims: [chat("Found so far.")], ask_instead: instead }, { busy: true });
  expect(screen.getByText("I ran out of time.")).toBeVisible();
  expect(screen.getByText("Found so far.")).toBeVisible();
  expect(screen.getByRole("button", { name: instead })).toBeDisabled();
});

it("tells what little homie is doing from the conversation", () => {
  const options = [{ agent: "Fade", ability: "Haunt", text: "Haunt can reveal players on site." }];
  const answer: Answer = { status: "answered", left_out: false, claims: [fact(), fact()], options };
  const now = { asksSoon: false, asking: false, answer: null };
  expect(homieState(now)).toBe("idle");
  expect(homieState({ ...now, asksSoon: true })).toBe("listening");
  expect(homieState({ ...now, asksSoon: true, asking: true })).toBe("thinking");
  expect(homieState({ ...now, answer, revealed: 1 })).toBe("talking");
  expect(homieState({ ...now, answer, revealed: 2 })).toBe("done");
  expect(homieState({ ...now, answer })).toBe("done");
  expect(homieState({ ...now, answer: { ...answer, options: [] } })).toBe("unsure");
  expect(homieState({ ...now, answer: { status: "not_in_data", left_out: false } })).toBe("unsure");
});

it("names a briefing card, and who played another agent in which game", () => {
  show({
    title: "Briefing on South - this game only", claims: [fact()],
    options: [
      { agent: "Fade", ability: "Haunt", text: "Haunt can reveal who is close.", plan: [] },
      { agent: "Jett", ability: "Updraft", text: "Updraft can get someone up high.", plan: [], game_id: "earlier",
        game_name: "North vs East - Ascent, 1 Jan 2030", player_id: "wren", player_name: "Wren" },
    ],
  });
  expect(screen.getByRole("heading", { name: "Briefing on South - this game only" })).toBeVisible();
  expect(screen.getAllByText(/^If we played another agent/)).toHaveLength(1);
  expect(screen.getByText("If we played another agent: Wren played Jett in North vs East - Ascent, 1 Jan 2030.")).toBeVisible();
});

it("names each game of a wider fact beside its own rounds, and asks again without a game", async () => {
  const label = (game_id: string, date: string) =>
    ({ game_id, date, map: "Ascent", team_one: "Paper Rex", team_two: "Sentinels", source: "invented" as const, missing: {} });
  const paper = [label("paper.1", "2030-10-30"), label("paper.2", "2030-09-21")];
  const looked = { opponent: "Paper Rex", this_game: false, weaker: false, round_count: 1 };
  const { user, openRound, askAgain } = show({
    claims: [chat("Sentinels used a turret in 1 of 2 rounds against Paper Rex.", {
      ticks: [tick(7, true, 23.5, "paper.1"), tick(7, false, null, "paper.2")],
      scope: { games: paper, opponent: "Paper Rex", this_game: false, with_this_game: false, weaker: false },
    })],
    looked_at: paper.map(game => ({ ...looked, game })),
    not_looked_at: [{ kind: "other_maps", text: "Sentinels on other maps", game_ids: ["haven"], look: "other_maps" }],
  }, { choice: { look: "same_map" } });
  const october = screen.getByRole("list", { name: "Rounds counted, vs Paper Rex, 30 Oct" });
  await user.click(within(october).getByRole("link", { name: "Round 7: yes, vs Paper Rex, 30 Oct" }));
  expect(openRound).toHaveBeenCalledExactlyOnceWith(7, 23.5, "paper.1");
  const september = screen.getByRole("list", { name: "Rounds counted, vs Paper Rex, 21 Sep" });
  expect(within(september).getByRole("link", { name: "Round 7: no, vs Paper Rex, 21 Sep" })).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Leave out vs Paper Rex, 30 Oct" }));
  expect(askAgain).toHaveBeenLastCalledWith({ look: "same_map", leave_out: ["paper.1"] });
  await user.click(screen.getByRole("button", { name: "Include - weaker evidence" }));
  expect(askAgain).toHaveBeenLastCalledWith({ look: "other_maps" });
});
