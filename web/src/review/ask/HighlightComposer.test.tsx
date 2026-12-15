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
