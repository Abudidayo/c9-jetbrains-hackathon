import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sayAfter, SnapshotToast, toastTime } from "./SnapshotCamera";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const beside = createRef<HTMLElement>();

it("goes after a while even when the review is drawn again meanwhile, as it is while a round plays", () => {
  const done = vi.fn();
  // Each drawing of the review hands the toast a new function, as an arrow written in place does.
  const view = render(<SnapshotToast open={() => {}} done={() => done()} beside={beside} />);
  for (let elapsed = 0; elapsed < toastTime - 200; elapsed += 200) {
    act(() => { vi.advanceTimersByTime(200); });
    view.rerender(<SnapshotToast open={() => {}} done={() => done()} beside={beside} />);
  }
  expect(done).not.toHaveBeenCalled();
  act(() => { vi.advanceTimersByTime(400); });
  expect(done).toHaveBeenCalledTimes(1);
});

it("puts its live region on the page before its words, so a screen reader announces them", () => {
  render(<SnapshotToast open={() => {}} done={() => {}} beside={beside} />);
  const status = screen.getByRole("status");
  expect(status).toHaveTextContent("");
  act(() => { vi.advanceTimersByTime(sayAfter); });
  expect(status).toHaveTextContent("Saved to Evaluations");
});
