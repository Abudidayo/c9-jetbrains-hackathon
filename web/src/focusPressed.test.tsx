import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import { focusPressedControls } from "./focusPressed";

let stop: () => void;
beforeEach(() => { stop = focusPressedControls(); });
afterEach(() => { stop(); cleanup(); });

// Like Safari, these presses give nothing the focus by themselves.
function press(element: Element) {
  fireEvent.mouseDown(element);
  fireEvent.mouseUp(element);
  fireEvent.click(element);
}

it("gives a clicked button the focus before the click does anything", () => {
  let focused: Element | null = null;
  render(<button type="button" onClick={() => { focused = document.activeElement; }}><svg data-testid="icon" /> Share</button>);
  press(screen.getByTestId("icon"));
  expect(focused).toBe(screen.getByRole("button", { name: "Share" }));
});

it("gives the focus to the box a clicked label is for", () => {
  render(<label><input type="checkbox" /><span>Round 1</span></label>);
  press(screen.getByText("Round 1"));
  expect(screen.getByRole("checkbox")).toHaveFocus();
});

it("leaves the focus alone when the button keeps the press from taking it", () => {
  render(<><input aria-label="Note" /><button type="button" onMouseDown={(event) => event.preventDefault()}>Bold</button></>);
  screen.getByRole("textbox").focus();
  press(screen.getByRole("button"));
  expect(screen.getByRole("textbox")).toHaveFocus();
});

it("leaves the focus alone when a click comes from code, or the press started somewhere else", () => {
  render(<><button type="button">Play</button><button type="button">Next round</button></>);
  const [play, next] = screen.getAllByRole("button");
  play.click();
  expect(document.body).toHaveFocus();
  fireEvent.mouseDown(play);
  fireEvent.click(next);
  expect(document.body).toHaveFocus();
});
