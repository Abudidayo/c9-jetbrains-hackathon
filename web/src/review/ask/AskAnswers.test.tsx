import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { personLeft, type Answer, type AskRequest } from "../../api/client";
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
async function openAsk(reply: Reply, saved?: { text: string; asked_at: string }[], signIn?: () => Response | Promise<Response>) {
  const service = { asked: [] as AskRequest[], signals: [] as AbortSignal[], signIns: 0, saved: undefined as unknown, read: undefined as Promise<void> | undefined };
  const nothing = () => Response.json({ detail: "No saved work here yet." }, { status: 404 });
  vi.stubGlobal("fetch", vi.fn(async (url: string, options?: RequestInit) => {
    if (url === `/api${path}`) return Response.json(detail);
    if (url === `/api${path}/ask`) {
      service.asked.push(JSON.parse(String(options?.body)) as AskRequest);
      service.signals.push(options!.signal!);
      return reply(options!.signal!);
    }
    if (url === "/api/auth/sign-in" && signIn) {
      service.signIns++;
      return signIn();
    }
    if (url === `/api/work${path}/questions` && options?.method === "PUT") {
      service.saved = JSON.parse(String(options.body));
      return new Response(null, { status: 204 });
    }
    if (url === `/api/work${path}/questions`) {
      await service.read;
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
  expect(within(panel).getByText("Thinking...")).toBeVisible();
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
  expect(screen.getByRole("button", { name: /^Round 2 of \d+, pick a round$/ })).toBeVisible();
  expect(screen.getByRole("slider")).toHaveValue("30");
  await user.click(within(panel).getByRole("button", { name: "Round 1: no" }));
  expect(screen.getByRole("button", { name: /^Round 1 of \d+, pick a round$/ })).toBeVisible();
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
  expect(await within(panel).findByText("Answer not kept")).toBeVisible();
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

const signInFirst = () => Response.json({ detail: "Sign in to use Team Scouter." }, { status: 401 });
const judge = () => Response.json({ name: "Judge", email: "judge@example.test" });

/** The same on the hosted sample site, without the questions an earlier test left in the tab. */
async function openHosted(reply: Reply, signIn: () => Response | Promise<Response> = judge) {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  const opened = await openAsk(reply, undefined, signIn);
  const reset = within(opened.panel).queryByRole("button", { name: "New question" });
  if (reset) await opened.user.click(reset);
  return opened;
}

it("asks a judge to sign in on the hosted site, then asks the same question once more", async () => {
  const reply = vi.fn<Reply>(() => Response.json(answer)).mockImplementationOnce(signInFirst);
  const { service, user, panel, field } = await openHosted(reply);
  await user.type(field, `${question}{Enter}`);
  const email = await within(panel).findByLabelText("Email");
  expect(email).toHaveFocus();
  expect(panel).toHaveAttribute("data-state", "idle");
  expect(within(panel).queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  await user.type(email, "judge@example.test");
  await user.type(within(panel).getByLabelText("Password"), "invented password{Enter}");
  expect(await within(panel).findByText(answer.claims![0].text)).toBeVisible();
  expect(within(panel).queryByLabelText("Email")).not.toBeInTheDocument();
  expect(field).toHaveFocus();
  expect(service.signIns).toBe(1);
  expect(service.asked).toHaveLength(2);
  expect(service.asked[1]).toEqual(service.asked[0]);
  expect(within(panel).getAllByText(question)).toHaveLength(1);
});

/** The answer over this game and another one, which can be left out to count again. */
const label = (game_id: string) =>
  ({ game_id, date: "2030-01-01", map: "Ascent", team_one: "North", team_two: "South", source: "invented" as const, missing: {} });
const looked = { opponent: "South", weaker: false, round_count: 2 };
const wide: Answer = { ...answer, looked_at: [
  { ...looked, game: label(inventedGame.id), this_game: true }, { ...looked, game: label("other"), this_game: false },
] };

it("keeps the answer while a judge whose sign-in has run out signs in to count again", async () => {
  const reply = vi.fn<Reply>(() => Response.json(answer)).mockImplementationOnce(() => Response.json(wide))
    .mockImplementationOnce(signInFirst);
  const { service, user, panel, field } = await openHosted(reply);
  await user.type(field, `${question}{Enter}`);
  await user.click(await within(panel).findByRole("button", { name: /^Leave out vs South/ }));
  const email = await within(panel).findByLabelText("Email");
  expect(within(panel).getByText(answer.claims![0].text)).toBeVisible();
  await user.type(email, "judge@example.test");
  await user.type(within(panel).getByLabelText("Password"), "invented password{Enter}");
  await waitFor(() => expect(service.asked.map(({ leave_out }) => leave_out ?? [])).toEqual([[], ["other"], ["other"]]));
});

it("says an answer wasn't counted again, not that its question wasn't asked, when another question takes the form", async () => {
  const reply = vi.fn<Reply>(signInFirst).mockImplementationOnce(() => Response.json(wide));
  const { user, panel, field } = await openHosted(reply);
  await user.type(field, `${question}{Enter}`);
  await user.click(await within(panel).findByRole("button", { name: /^Leave out vs South/ }));
  await within(panel).findByLabelText("Email");
  await user.type(field, "Another one?{Enter}");
  expect(await within(panel).findByText("This answer wasn't counted again.")).toBeVisible();
  expect(within(panel).queryByText("This question wasn't asked.")).not.toBeInTheDocument();
  expect(within(panel).getByText(answer.claims![0].text)).toBeVisible();
});

it.each(["another question", "counting again"])("signs in once when %s comes while a slow sign-in is on its way", async what => {
  let letIn!: () => void;
  const slow = new Promise<Response>(resolve => { letIn = () => resolve(judge()); });
  let signedIn = false;
  void slow.then(() => { signedIn = true; });
  const reply = vi.fn<Reply>(() => signedIn ? Response.json(answer) : signInFirst())
    .mockImplementationOnce(() => Response.json(wide));
  const { service, user, panel, field } = await openHosted(reply, () => slow);
  await user.type(field, `${question}{Enter}`);
  const leaveOut = { name: /^Leave out vs South/ };
  await user.click(await within(panel).findByRole("button", leaveOut));
  await user.type(await within(panel).findByLabelText("Email"), "judge@example.test");
  await user.type(within(panel).getByLabelText("Password"), "invented password{Enter}");
  if (what === "counting again") await user.click(within(panel).getByRole("button", leaveOut));
  else await user.type(field, "Another one?{Enter}");
  expect(await within(panel).findByText("Thinking...")).toBeVisible();
  expect(service.asked).toHaveLength(2);
  letIn();
  await waitFor(() => expect(within(panel).queryByText("Thinking...")).not.toBeInTheDocument());
  expect(within(panel).queryByLabelText("Email")).not.toBeInTheDocument();
  expect([service.signIns, service.asked.length]).toEqual([1, 3]);
});

it("shows nobody what the person before them asked, and still asks the question they signed in for", async () => {
  const reply = vi.fn<Reply>(() => Response.json(answer)).mockImplementationOnce(signInFirst)
    .mockImplementationOnce(() => Response.json(wide)).mockImplementationOnce(signInFirst);
  const people = ["first@example.test", "second@example.test"];
  const { service, user, panel, field } = await openHosted(reply, () => Response.json({ name: "Judge", email: people[service.signIns - 1] }));
  const signInAs = async (email: string) => {
    await user.type(await within(panel).findByLabelText("Email"), email);
    await user.type(within(panel).getByLabelText("Password"), "invented password{Enter}");
  };
  await user.type(field, `${question}{Enter}`);
  await signInAs(people[0]);
  expect(await within(panel).findByText(answer.claims![0].text)).toBeVisible();
  // The session ends, and someone else signs in to ask their own question.
  await user.type(field, "Another one?{Enter}");
  await signInAs(people[1]);
  await waitFor(() => expect(service.asked).toHaveLength(4));
  expect(await within(panel).findByText(answer.claims![0].text)).toBeVisible();
  expect(within(panel).getByText("Another one?")).toBeVisible();
  expect(within(panel).queryByText(question)).not.toBeInTheDocument();
});

it("keeps a question still being typed for the same person after a visit elsewhere, and never for the next one", async () => {
  const first = await openAsk(() => Response.json(answer));
  await first.user.type(first.field, "Half a question");
  first.review.unmount();
  const back = await openAsk(() => Response.json(answer));
  expect(back.field).toHaveValue("Half a question");
  expect(back.service.asked).toHaveLength(0);
  back.review.unmount();
  // Someone signs out, or someone else signs in, with the review open or not.
  for (const [signedIn, open] of [[false, false], [true, false], [true, true]]) {
    const before = await openAsk(() => Response.json(answer));
    await before.user.type(before.field, "Theirs only");
    if (open) act(() => personLeft(signedIn));
    before.review.unmount();
    if (!open) personLeft(signedIn);
    const next = await openAsk(() => Response.json(answer));
    expect(next.field).toHaveValue("");
    next.review.unmount();
  }
});

it("starts empty once someone signs out, also in a review opened later", async () => {
  const { user, panel, field, review } = await openHosted(() => Response.json(answer));
  await user.type(field, `${question}{Enter}`);
  expect(await within(panel).findByText(answer.claims![0].text)).toBeVisible();
  await user.type(field, "Half a question");
  act(() => personLeft());
  expect(within(panel).queryByText(question)).not.toBeInTheDocument();
  expect(within(panel).queryByText(answer.claims![0].text)).not.toBeInTheDocument();
  expect(field).toHaveValue("");
  await user.type(field, "Asked by the next one?{Enter}");
  expect(await within(panel).findByText(answer.claims![0].text)).toBeVisible();
  review.unmount();
  personLeft();
  const later = await openAsk(() => Response.json(answer));
  expect(within(later.panel).queryByText("Asked by the next one?")).not.toBeInTheDocument();
});

it("asks nothing after a wrong password", async () => {
  const { service, user, panel, field } = await openHosted(signInFirst,
    () => Response.json({ detail: "Wrong email or password." }, { status: 401 }));
  await user.type(field, `${question}{Enter}`);
  await user.type(await within(panel).findByLabelText("Email"), "judge@example.test");
  await user.type(within(panel).getByLabelText("Password"), "wrong{Enter}");
  expect(await within(panel).findByRole("alert")).toHaveTextContent("Wrong email or password.");
  expect(within(panel).getByLabelText("Email")).toHaveValue("judge@example.test");
  expect(service.asked).toHaveLength(1);
});

it("lets a judge who signed in with another login sign in with the right one", async () => {
  const detail = "This login can't ask little homie. Sign in with the login you were given for judging.";
  const reply = vi.fn<Reply>(() => Response.json(answer))
    .mockImplementationOnce(() => Response.json({ detail }, { status: 403 }));
  const { user, panel, field } = await openHosted(reply);
  await user.type(field, `${question}{Enter}`);
  expect(await within(panel).findByRole("alert")).toHaveTextContent(detail);
  await user.type(within(panel).getByLabelText("Email"), "judge@example.test");
  await user.type(within(panel).getByLabelText("Password"), "invented password{Enter}");
  expect(await within(panel).findByText(answer.claims![0].text)).toBeVisible();
});

it("shows one sign-in form at a time", async () => {
  const { user, panel, field } = await openHosted(signInFirst);
  await user.type(field, `${question}{Enter}`);
  await within(panel).findByLabelText("Email");
  await user.type(field, "Another one?{Enter}");
  expect(await within(panel).findByRole("button", { name: "Try again" })).toBeEnabled();
  expect(await within(panel).findAllByLabelText("Email")).toHaveLength(1);
});

it("says little homie can't answer yet where the site isn't set up for questions", async () => {
  const { user, panel, field } = await openHosted(() => Response.json({ detail: "Not Found" }, { status: 404 }));
  await user.type(field, `${question}{Enter}`);
  expect(await within(panel).findByRole("alert")).toHaveTextContent("Little homie can't answer questions yet.");
});

it("leaves the focus in the next question while the judge types it", async () => {
  let refuse!: (response: Response) => void;
  const { user, panel, field } = await openHosted(() => new Promise(resolve => { refuse = resolve; }));
  await user.type(field, `${question}{Enter}`);
  await user.type(field, "And the next");
  refuse(signInFirst());
  expect(await within(panel).findByLabelText("Email")).toBeVisible();
  expect(field).toHaveFocus();
});

it.each([
  [409, "Little homie is still answering the last question."],
  [429, "You have reached today's limit of 2 questions. You can ask again from midnight UTC, the start of 1 January."],
  [503, "Little homie is busy right now. Wait a minute and ask again."],
])("shows the hosted service's own sentence for %i, and tries again without a sign-in", async (status, detail) => {
  const reply = vi.fn<Reply>(() => Response.json(answer))
    .mockImplementationOnce(() => Response.json({ detail }, { status }));
  const { service, user, panel, field } = await openHosted(reply);
  await user.type(field, `${question}{Enter}`);
  const notice = await within(panel).findByRole("alert");
  expect(notice).toHaveTextContent(detail);
  if (status === 429) {
    expect(notice).not.toHaveClass("form-error");
    expect(field).not.toHaveAttribute("aria-invalid");
  } else {
    expect(notice).toHaveClass("form-error");
    expect(field).toHaveAttribute("aria-invalid", "true");
  }
  expect(within(panel).queryByLabelText("Email")).not.toBeInTheDocument();
  await user.click(within(panel).getByRole("button", { name: "Try again" }));
  expect(await within(panel).findByText(answer.claims![0].text)).toBeVisible();
  expect(service.asked[1]).toEqual(service.asked[0]);
});

it.each([401, 403])("shows no sign-in form in the coach's own app for %i", async status => {
  const { user, panel, field } = await openAsk(() => Response.json({ detail: "Not allowed here." }, { status }));
  await user.type(field, `${question}{Enter}`);
  expect(await within(panel).findByRole("alert")).toHaveTextContent("Not allowed here.");
  expect(within(panel).queryByLabelText("Email")).not.toBeInTheDocument();
});

it("tells onAnswer once about each answer that arrives", () => {
  const onAnswer = vi.fn();
  const asked = { text: question, asked_at: "2000-01-01T12:00:00Z" };
  const work = (latest: Answer | null) => ({
    questions: [asked], canAsk: true, asking: false, latest, homie: () => "done",
    replyTo: () => ({ state: "answered", answer, request: { question: "", team_id: "north" } }),
  }) as unknown as ReturnType<typeof useQuestions>;
  const panel = (latest: Answer | null) => (
    <AskPanel open economy={false} work={work(latest)} field={{ current: null }} highlight={null}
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

it("stops a question save still reading the previous list when the person leaves", async () => {
  const { user, field, service } = await openAsk(() => Response.json(answer));
  let release = () => {};
  service.read = new Promise<void>(resolve => { release = resolve; });
  await user.type(field, `${question}{Enter}`);
  await waitFor(() => expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith("/questions"))).toHaveLength(2));
  await act(async () => {
    personLeft();
    release();
  });
  expect(service.saved).toBeUndefined();
});
