import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { MapProjection } from "../../map/projection";
import type { Mark } from "./HomieMarks";
import { ClearHomieDrawing, HomieLayer } from "./HomieLayer";
import { drawTime, moveTime, useHomieLayer } from "./useHomieLayer";

const view = { rotation: 0, project: point => point, unproject: point => point } as MapProjection;
const label = (name: string, x = 100): Mark => ({ shows: "cast", kind: "Text", points: [{ x, y: 100 }], label: name });

let homie: ReturnType<typeof useHomieLayer>;
function Review() {
  const drawing = useHomieLayer();
  useLayoutEffect(() => { homie = drawing; });
  return (
    <>
      <svg><HomieLayer layer={drawing.layer} view={view} mapName="Invented" /></svg>
      <ClearHomieDrawing layer={drawing.layer} clear={drawing.clear} />
    </>
  );
}

const wait = (time: number) => act(() => vi.advanceTimersByTime(time));
const drawn = () => [...document.querySelectorAll("[data-drawing]")].map(mark => mark.textContent);
const cursor = () => document.querySelector(".homie-cursor");
const play = (steps: Mark[][], onStep = vi.fn()) => {
  act(() => homie.play(steps, { onStep }));
  return onStep;
};
const hideTab = (hidden: boolean) => vi.spyOn(document, "hidden", "get").mockReturnValue(hidden);
const askForLessMotion = () => vi.stubGlobal("matchMedia", () => ({ matches: true }));

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("walks to each fact, draws it, then says it is shown", () => {
  render(<Review />);
  const onStep = play([[label("one"), label("one more")], [label("two", 300)]]);
  expect([homie.state, drawn()]).toEqual(["walking", []]);
  expect(cursor()?.getAttribute("aria-hidden")).toBe("true");

  wait(moveTime);
  expect([homie.state, drawn()]).toEqual(["drawing", ["one", "one more"]]);
  expect(onStep).not.toHaveBeenCalled();

  wait(drawTime);
  expect(onStep.mock.calls).toEqual([[0]]);
  expect([homie.state, drawn()]).toEqual(["walking", ["one", "one more"]]);

  wait(moveTime + drawTime);
  expect(onStep.mock.calls).toEqual([[0], [1]]);
  expect([homie.state, drawn()]).toEqual([null, ["one", "one more", "two"]]);
  expect(cursor()?.hasAttribute("data-leaving")).toBe(true);
});

test("a fact with nothing to draw is passed at once", () => {
  render(<Review />);
  const onStep = play([[], [label("two")], []]);
  expect(onStep.mock.calls).toEqual([[0]]);
  wait(moveTime + drawTime);
  expect(onStep.mock.calls).toEqual([[0], [1], [2]]);

  const none = play([[], []]);
  expect(none.mock.calls).toEqual([[0], [1]]);
  expect([homie.state, drawn(), cursor()]).toEqual([null, [], null]);
});

test("a new run or a plan takes the place of the one that is on", () => {
  render(<Review />);
  const first = play([[label("one")], [label("two")]]);
  wait(moveTime + drawTime + 10);
  const second = play([[label("other")]]);
  expect(drawn()).toEqual([]);
  wait(moveTime);
  expect(drawn()).toEqual(["other"]);

  act(() => homie.show([{ ...label("Plan: Fade, Haunt"), shows: "plan" }]));
  wait(5000);
  expect([homie.state, drawn(), cursor()]).toEqual([null, ["Plan: Fade, Haunt"], null]);
  expect(first.mock.calls).toEqual([[0]]);
  expect(second).not.toHaveBeenCalled();
});

test("showing a plan from onStep ends the run there", () => {
  render(<Review />);
  const onStep = play([[label("one")], [label("two")]], vi.fn(() => homie.show([label("plan")])));
  wait(5000);
  expect(onStep.mock.calls).toEqual([[0]]);
  expect(drawn()).toEqual(["plan"]);
});

test("one click clears the layer and stops the run", () => {
  render(<Review />);
  expect(screen.queryByRole("button")).toBeNull();
  const onStep = play([[label("one")], [label("two")]]);
  expect(screen.queryByRole("button")).toBeNull();
  wait(moveTime);
  fireEvent.click(screen.getByRole("button", { name: "Clear little homie's drawing" }));
  wait(5000);
  expect([homie.state, drawn(), cursor()]).toEqual([null, [], null]);
  expect(screen.queryByRole("button")).toBeNull();
  expect(onStep).not.toHaveBeenCalled();
});

test("leaving the review stops the run", () => {
  const { unmount } = render(<Review />);
  const onStep = play([[label("one")]]);
  unmount();
  vi.advanceTimersByTime(5000);
  expect(vi.getTimerCount()).toBe(0);
  expect(onStep).not.toHaveBeenCalled();
});

test("with less motion, everything is there at once and no cursor moves", () => {
  askForLessMotion();
  render(<Review />);
  const onStep = play([[label("one")], [], [label("three")]]);
  expect(onStep.mock.calls).toEqual([[0], [1], [2]]);
  expect([homie.state, drawn(), cursor()]).toEqual([null, ["one", "three"], null]);
});

test("hiding the browser tab shows the rest of the answer at once", () => {
  render(<Review />);
  const onStep = play([[label("one")], [label("two")], [label("three")]]);
  wait(moveTime + drawTime + 10);
  hideTab(true);
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(onStep.mock.calls).toEqual([[0], [1], [2]]);
  expect([homie.state, drawn(), cursor()]).toEqual([null, ["one", "two", "three"], null]);
  wait(5000);
  expect(onStep).toHaveBeenCalledTimes(3);
});

test("nothing on the layer takes the pointer", () => {
  render(<Review />);
  act(() => homie.show([label("one")]));
  expect(document.querySelector(".homie-layer")?.getAttribute("pointer-events")).toBe("none");
});
