import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { HighlightComposer } from "./HighlightComposer";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function openComposer(screenWidth: number, pick = { left: 40, top: 100, right: 140, bottom: 200 }) {
  vi.stubGlobal("innerWidth", screenWidth);
  render(
    <HighlightComposer name="B Main" pick={() => pick} prefer="right" outlined={false} suggestions={["Invented question?"]}
      bounds={() => ({ left: 0, top: 0, right: screenWidth, bottom: 640 })} stopAt={() => screenWidth}
      canAsk ask={() => {}} cancel={() => {}} />,
  );
  return screen.getByRole("dialog", { name: "Ask about B Main" });
}

it("fits a 320 pixel screen, 16 pixels in from each side, so Send and Close stay on screen", () => {
  const box = openComposer(320);
  expect(box.style.width).toBe("288px");
  expect(box.style.left).toBe("16px");
  expect(box.style.visibility).toBe("");
});

it("keeps the board's 344 pixel box beside what was highlighted on a wide screen", () => {
  const box = openComposer(1440);
  expect(box.style.width).toBe("344px");
  expect(box.style.left).toBe("154px");
});

it("fits a 320 by 240 pixel screen with three suggestions: the box scrolls inside, and Send stays on screen", () => {
  // jsdom lays nothing out, so the box says it is taller than the screen, as three suggestions make it there.
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("ask-composer-picks") ? 300 : 400;
  });
  vi.stubGlobal("innerWidth", 320);
  vi.stubGlobal("innerHeight", 240);
  render(
    <HighlightComposer name="B Main" pick={() => ({ left: 40, top: 180, right: 140, bottom: 230 })} prefer="right"
      outlined={false} suggestions={["Invented one?", "Invented two?", "Invented three?"]}
      bounds={() => ({ left: 0, top: 0, right: 320, bottom: 640 })} stopAt={() => 320}
      canAsk ask={() => {}} cancel={() => {}} />,
  );
  const box = screen.getByRole("dialog", { name: "Ask about B Main" });
  expect(box.style.maxHeight).toBe("158px");
  const top = parseFloat(box.style.top);
  expect(top).toBe(8);
  expect(top + 158).toBeLessThan(180);
  // Only the suggestions scroll. The question field and Send sit above them, always in the box.
  const picks = box.querySelector(".ask-composer-picks")!;
  expect(picks.querySelectorAll(".ask-composer-question")).toHaveLength(3);
  expect(picks).not.toContainElement(screen.getByRole("button", { name: "Send" }));
  vi.restoreAllMocks();
});
