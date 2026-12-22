import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import type { Answer, AskRequest } from "../../api/client";
import { inventedGame } from "../../api/fixtures";
import type { components } from "../../api/schema";
import { GameReview } from "../GameReview";
import { AskPanel } from "./AskPanel";
import type { useQuestions } from "./useQuestions";

// An invented practice game between two invented teams, with two rounds.
const path = `/games/${encodeURIComponent(inventedGame.id)}`;
const detail: components["schemas"]["GameDetail"] = {
  game: {
    ...inventedGame,
    teams: [{ id: "a", name: "North", rounds_won: 2, missing: {} }, { id: "b", name: "South", rounds_won: 0, missing: {} }],
  },
  rounds: [1, 2].map(number => ({
    number, started_at: `2030-01-01T1${number}:00:00Z`, ended_at: `2030-01-01T1${number}:01:30Z`, winner_team_id: "a",
    end_reason: null, score_after: null, missing: {},
    teams: [["a", "attacker"], ["b", "defender"]].map(([team_id, side]) =>
      ({ team_id, side, credits: null, loadout_value: null, missing: {} })),
  })),
  missing: {},
};
const question = "Who won more fights between One and Two?";
const answer: Answer = {
  status: "answered", left_out: false,
  claims: [{
    text: "One won 1 of 1 fight against Two over 2 rounds.", rounds: [], tool: "duels", opens_in: "Economy", filters: {},
    counted_over: "North", not_counted: [], count: 1, out_of: 2, marks: [], missing: {},
    ticks: [1, 2].map(round_number =>
      ({ game_id: inventedGame.id, round_number, found: round_number === 2, seconds: round_number === 2 ? 30 : null, missing: {} })),
    view: { kind: "economy_chart", moment: null },
  }],
  options: [{ agent: "Fade", ability: "Haunt", text: "Haunt can reveal players on site." }],
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

type Reply = (signal: AbortSignal) => Response | Promise<Response>;

/** Opens the review with Ask open. Each question is given to `reply`. */
async function openAsk(reply: Reply, saved?: { text: string; asked_at: string }[]) {
  const service = { asked: [] as AskRequest[], signals: [] as AbortSignal[], saved: undefined as unknown };
  const nothing = () => Response.json({ detail: "No saved work here yet." }, { status: 404 });
  vi.stubGlobal("fetch", vi.fn(async (url: string, options?: RequestInit) => {
    if (url === `/api${path}`) return Response.json(detail);
    if (url === `/api${path}/ask`) {
      service.asked.push(JSON.parse(String(options?.body)) as AskRequest);
      service.signals.push(options!.signal!);
      return reply(options!.signal!);
    }
    if (url === `/api/work${path}/questions` && options?.method === "PUT") {
      service.saved = JSON.parse(String(options.body));
      return new Response(null, { status: 204 });
    }
    if (url === `/api/work${path}/questions`) {
      return saved ? Response.json({ schema_version: 1, updated_at: "2000-01-01T12:00:00Z", content: saved }) : nothing();
    }
    if (url.startsWith("/api/work/")) return nothing();
    if (url.startsWith(`/api${path}/rounds/`)) {
      return Response.json({ game_id: inventedGame.id, round_number: 1, players: [], events: [], missing: {}, alive: [], star_uses: [] });
    }
    return Response.json({ detail: "Not part of this test." }, { status: 503 });
  }));
  const user = userEvent.setup();
  const review = render(
    <MemoryRouter initialEntries={[`/library${path}`]}>
      <Routes><Route path="/library/games/:gameId" element={<GameReview />} /></Routes>
    </MemoryRouter>,
  );
  await user.click(await screen.findByRole("button", { name: "Ask little homie" }));
  const panel = screen.getByRole("complementary", { name: "Ask little homie" });
  const field = within(panel).getByRole("textbox", { name: "Ask a question" });
  await waitFor(() => expect(field).not.toHaveAttribute("readonly"));
  return { service, user, panel, field, review };
}

/** A reply that waits until the test gives it, and stops when the request is stopped, as a browser's does. */
function waiting() {
  let give!: (response: Response) => void;
  const reply: Reply = signal => new Promise((resolve, reject) => {
    give = resolve;
    signal.addEventListener("abort", () => reject(signal.reason as Error));
  });
  return { reply, give: (response: Response) => give(response) };
}

it("sends one question at a time, then opens the rounds and the panel behind the answer", async () => {
  const { reply, give } = waiting();
  const { service, user, panel, field } = await openAsk(reply);
  expect(panel).toHaveAttribute("data-state", "idle");
  await user.type(field, question);
  expect(panel).toHaveAttribute("data-state", "listening");
  await user.keyboard("{Enter}");
  expect(within(panel).getByText("Little homie is working on it...")).toBeVisible();
  expect(panel).toHaveAttribute("data-state", "thinking");
  // The character by the map does the same.
  const character = document.querySelector(".ask-opener .little-homie");
  expect(character).toHaveAttribute("data-state", "thinking");
  // The Replay on screen goes with it, without the coach's drawings.
  expect(service.asked).toEqual([{
    question, team_id: "a", highlighted: [], view: expect.objectContaining({ kind: "replay_map", drawings: [] }),
  }]);

  await user.type(field, "Another one?{Enter}");
  expect(field).toHaveValue("Another one?");
  expect(within(panel).getByRole("button", { name: "Ask" })).toBeDisabled();
  expect(within(panel).getByRole("button", { name: "How do they hold A on defense?" })).toBeDisabled();
  expect(service.asked).toHaveLength(1);
  await user.clear(field);

  give(Response.json(answer));
  expect(await within(panel).findByText(answer.claims![0].text)).toBeVisible();
  expect(panel).toHaveAttribute("data-state", "done");
  expect(character).toHaveAttribute("data-state", "done");
  // The answer is never saved with the question.
  await waitFor(() => expect(service.saved).toMatchObject({
    schema_version: 1, content: [{ text: question, asked_at: expect.any(String) }],
  }));
  expect(JSON.stringify(service.saved)).not.toContain("won 1 of 1");

  await user.click(within(panel).getByRole("button", { name: "Round 2: yes" }));
  expect(screen.getByRole("radio", { name: /^Round 2,/ })).toBeChecked();
  expect(screen.getByRole("slider")).toHaveValue("30");
  await user.click(within(panel).getByRole("button", { name: "Round 1: no" }));
  expect(screen.getByRole("radio", { name: /^Round 1,/ })).toBeChecked();
  expect(screen.getByRole("slider")).toHaveValue("0");
  expect(panel).toBeVisible();

  await user.click(within(panel).getByRole("button", { name: "Open in Economy" }));
  expect(screen.getByRole("tab", { name: "Stats" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("tab", { name: "Economy" })).toHaveAttribute("aria-selected", "true");
  expect(panel).not.toBeVisible();
});

it("New question and leaving the game stop the question that is running, which can be tried again after leaving", async () => {
  const { reply } = waiting();
  const { service, user, panel, field, review } = await openAsk(reply);
  await user.type(field, `${question}{Enter}`);
  await user.click(within(panel).getByRole("button", { name: "New question" }));
  expect(service.signals[0].aborted).toBe(true);
  expect(within(panel).queryByText(question)).not.toBeInTheDocument();
  expect(panel).toHaveAttribute("data-state", "idle");

  await user.type(field, `${question}{Enter}`);
  expect(service.signals[1].aborted).toBe(false);
  review.unmount();
  expect(service.signals[1].aborted).toBe(true);

  const { text, asked_at } = (service.saved as { content: { text: string; asked_at: string }[] }).content[0];
  const back = await openAsk(() => Response.json(answer), [{ text, asked_at }]);
  expect(await within(back.panel).findByRole("alert")).toHaveTextContent("You left before little homie answered.");
  await back.user.click(within(back.panel).getByRole("button", { name: "Try again" }));
  expect(await within(back.panel).findByText(answer.claims![0].text)).toBeVisible();
});

it("says an earlier visit's answer isn't kept, and asks the question again in its place", async () => {
  const { service, user, panel } = await openAsk(() => Response.json(answer), [{ text: question, asked_at: "2000-01-01T12:00:00Z" }]);
  expect(await within(panel).findByText("The answer to this question isn't kept.")).toBeVisible();
  await user.click(within(panel).getByRole("button", { name: "Ask again" }));
  expect(await within(panel).findByText(answer.claims![0].text)).toBeVisible();
  expect(service.asked).toMatchObject([{ question }]);
  expect(within(panel).getAllByText(question)).toHaveLength(1);
});

it.each([
  ["busy", () => Response.json({ detail: "Little homie is still answering the last question." }, { status: 409 }),
    "Little homie is still answering the last question."],
  ["not accepted", () => Response.json({ detail: [{ loc: ["body", "question"] }] }, { status: 422 }),
    "Some information was missing or invalid. Check the details and try again."],
  ["without its model", () => Response.json({ detail: "Little homie's model stopped." }, { status: 503 }),
    "Little homie's model stopped."],
  ["out of reach", () => { throw new TypeError("Failed to fetch"); },
    "Could not reach the local match service. Check that it is running."],
])("says when little homie is %s, and tries the same question again", async (_, fail: () => Response, message) => {
  const reply = vi.fn<Reply>(() => Response.json(answer)).mockImplementationOnce(fail);
  const { service, user, panel, field } = await openAsk(reply);
  await user.type(field, `${question}{Enter}`);
  expect(await within(panel).findByRole("alert")).toHaveTextContent(message);
  expect(panel).toHaveAttribute("data-state", "idle");
  await user.click(within(panel).getByRole("button", { name: "Try again" }));
  expect(await within(panel).findByText(answer.claims![0].text)).toBeVisible();
  expect(within(panel).queryByRole("alert")).not.toBeInTheDocument();
  expect(service.asked[1]).toEqual(service.asked[0]);
});

it("keeps the answer when counting again without a game fails", async () => {
  const label = (game_id: string) =>
    ({ game_id, date: "2030-01-01", map: "Ascent", team_one: "North", team_two: "South", source: "invented" as const, missing: {} });
  const looked = { opponent: "South", weaker: false, round_count: 2 };
  const wide: Answer = { ...answer, looked_at: [
    { ...looked, game: label(inventedGame.id), this_game: true }, { ...looked, game: label("other"), this_game: false },
  ] };
  const stopped = () => Response.json({ detail: "Little homie's model stopped." }, { status: 503 });
  const reply = vi.fn<Reply>(stopped).mockImplementationOnce(() => Response.json(wide));
  const { service, user, panel, field } = await openAsk(reply);
  await user.type(field, `${question}{Enter}`);
  for (const attempt of [/^Leave out vs South/, "Try again"]) {
    await user.click(await within(panel).findByRole("button", { name: attempt }));
    expect(field).toHaveFocus();
    expect(await within(panel).findByRole("alert")).toHaveTextContent("Little homie's model stopped.");
    expect(within(panel).getByText(answer.claims![0].text)).toBeVisible();
    expect(within(panel).getByRole("list", { name: "Looked at" })).toBeVisible();
  }
  expect(service.asked.map(({ leave_out }) => leave_out ?? [])).toEqual([[], ["other"], ["other"]]);
});

it("sends nothing from the hosted sample site, which says little homie can't answer yet", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  const { service, user, panel, field } = await openAsk(() => Response.json(answer));
  await user.type(field, `${question}{Enter}`);
  expect(within(panel).getByText("Little homie can't answer questions yet.")).toBeVisible();
  expect(service.asked).toEqual([]);
});

it("tells onAnswer once about each answer that arrives", () => {
  const onAnswer = vi.fn();
  const asked = { text: question, asked_at: "2000-01-01T12:00:00Z" };
  const work = (latest: Answer | null) => ({
    questions: [asked], canAsk: true, asking: false, latest, homie: () => "done",
    replyTo: () => ({ state: "answered", answer, request: { question: "", team_id: "north" } }),
  }) as unknown as ReturnType<typeof useQuestions>;
  const panel = (latest: Answer | null) => (
    <AskPanel open economy={false} close={vi.fn()} work={work(latest)} field={{ current: null }} highlight={null}
      clearHighlight={vi.fn()} onTyping={vi.fn()} picture={() => null} about={vi.fn()} gameId={inventedGame.id} mapName={null}
      openRound={vi.fn()} openView={vi.fn()} onAnswer={onAnswer} revealed={0} />
  );
  // An answer from before the review was opened is shown whole and isn't told again.
  const { rerender } = render(panel(null));
  expect(onAnswer).not.toHaveBeenCalled();
  expect(screen.getByText(answer.claims![0].text)).toBeVisible();
  rerender(panel(answer));
  rerender(panel(answer));
  expect(onAnswer).toHaveBeenCalledExactlyOnceWith(answer);
  expect(screen.queryByText(answer.claims![0].text)).not.toBeInTheDocument();
});
