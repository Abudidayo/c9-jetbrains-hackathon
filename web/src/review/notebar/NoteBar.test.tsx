import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { NoteBar } from "./NoteBar";
import type { EvaluationEditor, NoteAdd, RoundMoment } from "../evaluation/useEvaluation";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const at = (seconds: number): RoundMoment => ({ round_number: 7, seconds });
const saving = { save: { state: "saved", message: null } as EvaluationEditor["save"], retry: () => {} };

function showBar(result: NoteAdd = "added", open = true) {
  const add = vi.fn((): NoteAdd => result);
  const keys = vi.fn();
  const view = render(
    <div id="review-panel" tabIndex={0} onKeyDown={keys}>
      <NoteBar shown open={open} now={at(40)} add={add} {...saving} />
    </div>,
  );
  const field = screen.getByRole("textbox", { name: /^Note at Round 7/, hidden: true });
  return { add, keys, field, view };
}

it("adds a note with the moment the coach started typing, then clears and says it went in", async () => {
  const user = userEvent.setup();
  const { add, field, view } = showBar();
  expect(field).toHaveAccessibleName("Note at Round 7, 0:40");
  await user.type(field, "Lurk");
  // The round plays on while the coach types.
  view.rerender(<div id="review-panel"><NoteBar shown open now={at(44)} add={add} {...saving} /></div>);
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

it("is out of reach while off, and takes the cursor when turned on", () => {
  const { field, view, add } = showBar("added", false);
  expect(field.closest(".note-bar")).toHaveAttribute("inert");
  expect(field).not.toHaveFocus();
  view.rerender(<div id="review-panel"><NoteBar shown open now={at(40)} add={add} {...saving} /></div>);
  expect(field.closest(".note-bar")).not.toHaveAttribute("inert");
  expect(field).toHaveFocus();
});

it("waits for the coach when it is on as the review opens", () => {
  const { field } = showBar();
  expect(field).not.toHaveFocus();
});

it("says a note went in only once it is saved, and a failed save in red with a way to try again", async () => {
  const user = userEvent.setup();
  const retry = vi.fn();
  const bar = (state: EvaluationEditor["save"]["state"], message: string | null = null) => (
    <NoteBar shown open now={at(40)} add={() => "added"} save={{ state, message }} retry={retry} />
  );
  const view = render(bar("idle"));
  await user.type(screen.getByRole("textbox"), "Lurk{Enter}");
  view.rerender(bar("saving"));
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
