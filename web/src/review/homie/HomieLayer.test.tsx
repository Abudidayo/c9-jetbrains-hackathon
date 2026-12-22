import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { MapProjection } from "../../map/projection";
import type { Mark } from "./homieDrawings";
import { ClearHomieDrawing, HomieLayer } from "./HomieLayer";
import { drawTime, moveTime, useHomieLayer } from "./useHomieLayer";

const view = { rotation: 0, project: point => point, unproject: point => point } as MapProjection;
const arrow = (x: number, y = 100, to = x + 60): Mark => ({ shows: "cast", kind: "Arrow", points: [{ x, y }, { x: to, y }], label: null });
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
const character = () => document.querySelector(".homie-out");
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
  expect(character()?.getAttribute("aria-hidden")).toBe("true");

  wait(moveTime);
  expect([homie.state, drawn()]).toEqual(["writing", ["one", "one more"]]);
  expect(onStep).not.toHaveBeenCalled();

  wait(drawTime);
  expect(onStep.mock.calls).toEqual([[0]]);
  expect([homie.state, drawn()]).toEqual(["walking", ["one", "one more"]]);

  wait(moveTime + drawTime);
  expect(onStep.mock.calls).toEqual([[0], [1]]);
  expect([homie.state, drawn()]).toEqual([null, ["one", "one more", "two"]]);
  expect(character()).toBeNull();
});

test("a fact with nothing to draw is passed at once", () => {
  render(<Review />);
  const onStep = play([[], [label("two")], []]);
  expect(onStep.mock.calls).toEqual([[0]]);
  wait(moveTime + drawTime);
  expect(onStep.mock.calls).toEqual([[0], [1], [2]]);

  const none = play([[], []]);
  expect(none.mock.calls).toEqual([[0], [1]]);
  expect([homie.state, drawn(), character()]).toEqual([null, [], null]);
});

test("a new run or a plan takes the place of the one that is on", () => {
  render(<Review />);
  const first = play([[label("one")], [label("two")]]);
  wait(moveTime + drawTime + 10);
  const second = play([[label("other")]]);
  expect(first.mock.calls).toEqual([[0], [1]]);
  expect(drawn()).toEqual([]);
  wait(moveTime);
  expect(drawn()).toEqual(["other"]);

  act(() => homie.show([{ ...label("Plan: Fade, Haunt"), shows: "plan" }]));
  wait(5000);
  expect([homie.state, drawn(), character()]).toEqual([null, ["Plan: Fade, Haunt"], null]);
  // Neither answer is left half shown.
  expect(first.mock.calls).toEqual([[0], [1]]);
  expect(second.mock.calls).toEqual([[0]]);
});

test("showing a plan from onStep ends the run there, with every fact said once", () => {
  render(<Review />);
  const onStep = play([[label("one")], [label("two")]], vi.fn(() => homie.show([label("plan")])));
  wait(5000);
  expect(onStep.mock.calls).toEqual([[0], [1]]);
  expect(drawn()).toEqual(["plan"]);
});

test("one click clears the layer, stops the run and shows the rest of the facts", () => {
  render(<Review />);
  expect(screen.queryByRole("button")).toBeNull();
  const onStep = play([[label("one")], [label("two")]]);
  expect(screen.queryByRole("button")).toBeNull();
  wait(moveTime);
  fireEvent.click(screen.getByRole("button", { name: "Clear little homie's drawing" }));
  wait(5000);
  expect([homie.state, drawn(), character()]).toEqual([null, [], null]);
  expect(screen.queryByRole("button")).toBeNull();
  expect(onStep.mock.calls).toEqual([[0], [1]]);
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
  expect([homie.state, drawn(), character()]).toEqual([null, ["one", "three"], null]);
});

test("hiding the browser tab shows the rest of the answer at once", () => {
  render(<Review />);
  const onStep = play([[label("one")], [label("two")], [label("three")]]);
  wait(moveTime + drawTime + 10);
  hideTab(true);
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(onStep.mock.calls).toEqual([[0], [1], [2]]);
  expect([homie.state, drawn(), character()]).toEqual([null, ["one", "two", "three"], null]);
  wait(5000);
  expect(onStep).toHaveBeenCalledTimes(3);
});

test("nothing on the layer takes the pointer", () => {
  render(<Review />);
  act(() => homie.show([label("one")]));
  expect(document.querySelector(".homie-layer")?.getAttribute("pointer-events")).toBe("none");
});

const homieShows = () => document.querySelector(".homie-out .little-homie")?.getAttribute("data-state");
const spot = () => document.querySelector(".homie-out")?.getAttribute("transform")?.match(/[\d.-]+/g)?.map(Number);

test("little homie walks to the arrow's head, draws there and writes when there is only text", () => {
  render(<Review />);
  play([[arrow(400, 500), label("one", 400)], [label("two", 300)]]);
  expect(homieShows()).toBe("walking");
  wait(moveTime);
  expect([homie.state, homieShows()]).toEqual(["drawing", "drawing"]);
  expect(spot()?.slice(0, 2)).toEqual([460, 500]);
  wait(drawTime + moveTime);
  expect([homie.state, homieShows()]).toEqual(["writing", "writing"]);
});
