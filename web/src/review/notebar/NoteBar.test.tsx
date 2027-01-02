import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { CopyContext } from "../../share/room";
import { NoteBar } from "./NoteBar";
import { getSession, ownCopy } from "../../api/client";
import { keepNoteDraft } from "./noteDrafts";
import type { EvaluationEditor, NoteAdd, RoundMoment } from "../evaluation/useEvaluation";

afterEach(() => {
  cleanup();
  for (let game = 1; game <= games; game += 1) keepNoteDraft(ownCopy(`game-${game}`), { text: "", started: null, sent: [] });
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const at = (seconds: number): RoundMoment => ({ round_number: 7, seconds });
// Each check has a game of its own, as an unfinished note is kept for its game.
let games = 0;
const saving = { loaded: true, save: { state: "saved", message: null } as EvaluationEditor["save"], retry: () => {} };

function showBar(result: NoteAdd = "added", open = true) {
  const add = vi.fn((): NoteAdd => result);
  const keys = vi.fn();
  const gameId = `game-${++games}`;
  const view = render(
    <div id="review-panel" tabIndex={0} onKeyDown={keys}>
      <NoteBar gameId={gameId} shown open={open} now={at(40)} add={add} blocks={[]} {...saving} locked={result === "locked"} />
    </div>,
  );
  const field = screen.getByRole("textbox", { name: /^Note at Round 7/, hidden: true });
  return { add, keys, field, view, gameId };
}

it("adds a note with the moment the coach started typing, then clears and says it went in", async () => {
  const user = userEvent.setup();
  const { add, field, view, gameId } = showBar();
  expect(field).toHaveAccessibleName("Note at Round 7, 0:40");
  await user.type(field, "Lurk");
  // The round plays on while the coach types.
  view.rerender(<div id="review-panel"><NoteBar gameId={gameId} shown open now={at(44)} add={add} blocks={[]} {...saving} /></div>);
  await user.type(field, " mid{Enter}");
  expect(add).toHaveBeenCalledWith("Lurk mid", at(40));
  expect(field).toHaveValue("");
  expect(screen.getByRole("status")).toHaveTextContent("Added");
  // The next note starts at the moment on the player then.
  await user.type(field, "Trade{Enter}");
  expect(add).toHaveBeenLastCalledWith("Trade", at(44));
});

it("lets the sign that a note went in go after a moment", () => {
  vi.useFakeTimers();
  const { field } = showBar();
  fireEvent.change(field, { target: { value: "Lurk" } });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(screen.getByRole("status")).toHaveTextContent("Added");
  act(() => vi.advanceTimersByTime(1700));
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
});

it("adds nothing for an empty note", async () => {
  const user = userEvent.setup();
  const { add, field } = showBar();
  await user.type(field, "   {Enter}");
  expect(add).not.toHaveBeenCalled();
});

it("keeps the review's keys out of the note, and leaves the field on Esc with the note kept", async () => {
  const user = userEvent.setup();
  const { keys, field } = showBar();
  await user.type(field, "a [[ ] {ArrowLeft}");
  expect(keys).not.toHaveBeenCalled();
  await user.keyboard("{Escape}");
  expect(field).toHaveValue("a [ ] ");
  expect(document.getElementById("review-panel")).toHaveFocus();
});

it.each([
  ["locked", "Not added: the evaluation is locked in"],
  ["full", "Not added: the evaluation is full"],
  ["unread", "Not added: the evaluation didn't open"],
] as const)("says so in red when the evaluation is %s, and keeps what was typed", async (result, words) => {
  const user = userEvent.setup();
  const { field } = showBar(result);
  await user.type(field, "Lurk{Enter}");
  expect(screen.getByRole("alert")).toHaveTextContent(words);
  expect(screen.getByRole("alert")).toHaveClass("form-error");
  expect(field).toHaveValue("Lurk");
  expect(field).toHaveAttribute("aria-invalid", "true");
  // Typing again clears the words.
  await user.type(field, "s");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("stops saying the evaluation is locked in once the coach presses Edit", async () => {
  const user = userEvent.setup();
  const { field, view, add, gameId } = showBar("locked");
  await user.type(field, "Lurk{Enter}");
  expect(screen.getByRole("alert")).toHaveTextContent("Not added: the evaluation is locked in");
  view.rerender(<div id="review-panel"><NoteBar gameId={gameId} shown open now={at(40)} add={add} blocks={[]} {...saving} /></div>);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(field).not.toHaveAttribute("aria-invalid");
  expect(field).toHaveValue("Lurk");
});

it("is out of reach while off, and takes the cursor when turned on", () => {
  const { field, view, add, gameId } = showBar("added", false);
  expect(field.closest(".note-bar")).toHaveAttribute("inert");
  expect(field).not.toHaveFocus();
  view.rerender(<div id="review-panel"><NoteBar gameId={gameId} shown open now={at(40)} add={add} blocks={[]} {...saving} /></div>);
  expect(field.closest(".note-bar")).not.toHaveAttribute("inert");
  expect(field).toHaveFocus();
});

it("leaves the cursor in Settings when turned on there, as the pop-up covers the field on a phone", () => {
  const { field, view, add, gameId } = showBar("added", false);
  const bar = (open: boolean) => (
    <div id="review-panel">
      <NoteBar gameId={gameId} shown open={open} now={at(40)} add={add} blocks={[]} {...saving} />
      <div role="dialog" aria-label="Settings"><button type="button">Write while you watch</button></div>
    </div>
  );
  view.rerender(bar(false));
  // A tap on a phone gives the switch no focus.
  view.rerender(bar(true));
  expect(field.closest(".note-bar")).not.toHaveAttribute("inert");
  expect(field).not.toHaveFocus();
});

it("waits for the coach when it is on as the review opens", () => {
  const { field } = showBar();
  expect(field).not.toHaveFocus();
});

it("says a note went in only once it is saved, and a failed save in red with a way to try again", async () => {
  const user = userEvent.setup();
  const retry = vi.fn();
  const bar = (state: EvaluationEditor["save"]["state"], message: string | null = null) => (
    <NoteBar gameId="game-save" shown open now={at(40)} add={() => "added"} blocks={[]} loaded save={{ state, message }} retry={retry} />
  );
  const view = render(bar("saving"));
  await user.type(screen.getByRole("textbox"), "Lurk{Enter}");
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
  view.rerender(bar("failed", "Could not reach the service."));
  expect(screen.getByRole("alert")).toHaveTextContent("Not saved. Could not reach the service.");
  expect(screen.getByRole("alert")).toHaveClass("form-error");
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(retry).toHaveBeenCalledOnce();
  view.rerender(bar("saved"));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent("Added");
});

it("puts a note back in the bar, unsent, when the person was changed to Can view before it was saved", async () => {
  const user = userEvent.setup();
  const gameId = `game-${++games}`;
  const bar = (state: EvaluationEditor["save"]["state"], shown = true, now = at(40)) => (
    <NoteBar gameId={gameId} shown={shown} open now={now} add={() => "added"} blocks={[]} loaded save={{ state, message: null }}
      retry={() => {}} />
  );
  const view = render(bar("saving"));
  await user.type(screen.getByRole("textbox"), "Wait for the flash{Enter}");
  expect(screen.getByRole("textbox")).toHaveValue("");
  // Can view: the bar is away, and the evaluation gave way to the saved one.
  view.rerender(bar("dropped", false, at(50)));
  // Can edit again: the note is there, at the moment it was started.
  view.rerender(bar("idle", true, at(60)));
  const field = screen.getByRole("textbox");
  expect(field).toHaveValue("Wait for the flash");
  expect(field).toHaveAccessibleName("Note at Round 7, 0:40");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("leaves a note that was saved in the evaluation when only the change after it was not", async () => {
  const user = userEvent.setup();
  const gameId = `game-${++games}`;
  const block = { id: "b1", kind: "text" as const, text: "Wait for the flash", moment: { round_number: 7, seconds: 40 } };
  const bar = (state: EvaluationEditor["save"]["state"], blocks: typeof block[], shown = true) => (
    <NoteBar gameId={gameId} shown={shown} open now={at(40)} add={() => "added"} blocks={blocks} loaded
      save={{ state, message: null }} retry={() => {}} />
  );
  const view = render(bar("saving", []));
  await user.type(screen.getByRole("textbox"), "Wait for the flash{Enter}Then push{Enter}");
  // The first note is saved and the second still on its way when it is changed to Can view.
  view.rerender(bar("dropped", [block], false));
  view.rerender(bar("idle", [block]));
  expect(screen.getByRole("textbox")).toHaveValue("Then push");
});

const leaving = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

it("keeps an unfinished note and its moment for the game when the coach leaves it and comes back", async () => {
  const user = userEvent.setup();
  const add = vi.fn((): NoteAdd => "added");
  const bar = (gameId: string, seconds: number) => <NoteBar gameId={gameId} shown open now={at(seconds)} add={add} blocks={[]} {...saving} />;
  const first = render(bar("game-left", 40));
  await user.type(screen.getByRole("textbox"), "Lurk mid");
  first.unmount();
  // Anywhere in the app, closing the page asks first. Another game has a bar of its own.
  expect(leaving()).toBe(true);
  const other = render(bar("game-other", 5));
  expect(screen.getByRole("textbox")).toHaveValue("");
  other.unmount();
  render(bar("game-left", 90));
  expect(screen.getByRole("textbox")).toHaveValue("Lurk mid");
  await user.type(screen.getByRole("textbox"), "{Enter}");
  expect(add).toHaveBeenCalledWith("Lurk mid", at(40));
  expect(leaving()).toBe(false);
});

it("says a note was not saved when that is found out after the coach left the game", async () => {
  const user = userEvent.setup();
  const bar = (state: EvaluationEditor["save"]["state"], loaded = true) => (
    <NoteBar gameId="game-failed" shown open now={at(40)} add={() => "added"} blocks={[]} loaded={loaded}
      save={{ state, message: state === "failed" ? "Could not reach the service." : null }} retry={() => {}} />
  );
  const first = render(bar("saving"));
  await user.type(screen.getByRole("textbox"), "Lurk{Enter}");
  first.unmount();
  const back = render(bar("idle", false));
  expect(screen.queryByRole("alert")).toBeNull();
  back.rerender(bar("failed"));
  expect(screen.getByRole("alert")).toHaveTextContent("Not saved. Could not reach the service.");
  back.rerender(bar("saved"));
  expect(screen.getByRole("status")).toHaveTextContent("Added");
  back.unmount();
  // Saved after all while the coach was away: nothing to say, now or at the next save of something else.
  const second = render(bar("saving"));
  await user.type(screen.getByRole("textbox"), "Trade{Enter}");
  second.unmount();
  const again = render(bar("idle"));
  again.rerender(bar("saved"));
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
});

it("keeps each copy's unfinished note and starting moment apart", async () => {
  const user = userEvent.setup();
  const add = vi.fn((): NoteAdd => "added");
  const open = (room: string | null, seconds: number) => render(
    <CopyContext value={room}>
      <NoteBar gameId="same-game" shown open now={at(seconds)} add={add} blocks={[]} {...saving} />
    </CopyContext>,
  );
  const mine = open(null, 10);
  await user.type(screen.getByRole("textbox"), "Private");
  mine.unmount();
  const shared = open("another-room", 20);
  expect(screen.getByRole("textbox")).toHaveValue("");
  await user.type(screen.getByRole("textbox"), "Shared");
  shared.unmount();
  const back = open(null, 30);
  await user.type(screen.getByRole("textbox"), "{Enter}");
  expect(add).toHaveBeenLastCalledWith("Private", at(10));
  back.unmount();
  open("another-room", 40);
  await user.type(screen.getByRole("textbox"), "{Enter}");
  expect(add).toHaveBeenLastCalledWith("Shared", at(20));
});

it.each([["their own game", null], ["someone else's game", "left-room"]])("keeps a note in %s for the same person only", async (_, room) => {
  const user = userEvent.setup();
  const here = async (email: string) => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ email, name: email })));
    await getSession();
  };
  const open = () => render(
    <CopyContext value={room}>
      <NoteBar gameId="left-game" shown open now={at(10)} add={() => "added"} blocks={[]} {...saving} />
    </CopyContext>,
  );
  await here("first@example.test");
  const page = open();
  await user.type(screen.getByRole("textbox"), "Private");
  page.unmount();
  await here("first@example.test");
  const again = open();
  expect(screen.getByRole("textbox")).toHaveValue("Private");
  again.unmount();
  await here("second@example.test");
  open();
  expect(screen.getByRole("textbox")).toHaveValue("");
});
