import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { HighlightComposer } from "./HighlightComposer";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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

function shortWindow() {
  // jsdom lays nothing out, so the box says it is taller than the screen, as three suggestions make it there.
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("ask-composer-picks") ? 300 : 400;
  });
  vi.stubGlobal("innerHeight", 240);
}

it("fits a 320 by 240 pixel screen with three suggestions: the box scrolls inside, and Send stays on screen", () => {
  shortWindow();
  vi.stubGlobal("innerWidth", 320);
  render(
    <HighlightComposer name="B Main" pick={() => ({ left: 40, top: 180, right: 140, bottom: 230 })} prefer="right"
      outlined={false} suggestions={["Invented one?", "Invented two?", "Invented three?"]}
      bounds={() => ({ left: 0, top: 0, right: 320, bottom: 640 })} stopAt={() => 320}
      canAsk ask={() => {}} cancel={() => {}} />,
  );
  const box = screen.getByRole("dialog", { name: "Ask about B Main" });
  expect(box.style.maxHeight).toBe("162px");
  const top = parseFloat(box.style.top);
  expect(top).toBe(8);
  expect(top + 162).toBeLessThan(180);
  // Only the suggestions scroll. The question field and Send sit above them, always in the box.
  const picks = box.querySelector(".ask-composer-picks")!;
  expect(picks.querySelectorAll(".ask-composer-question")).toHaveLength(3);
  expect(picks).not.toContainElement(screen.getByRole("button", { name: "Send" }));
});

it("uses a smaller gap before covering a highlight", () => {
  shortWindow();
  const box = openComposer(320, { left: 40, top: 176, right: 140, bottom: 220 });
  expect(parseFloat(box.style.top) + parseFloat(box.style.maxHeight)).toBeLessThanOrEqual(176);
});

it("keeps the box short when covering part of the highlight is unavoidable", () => {
  shortWindow();
  const box = openComposer(320, { left: 40, top: 50, right: 140, bottom: 190 });
  // The question and the first suggestion: 100 pixels of form, and "Or pick one" with one question under it.
  expect(box.style.maxHeight).toBe("162px");
});

it("shows the first suggestion under the question when the whole map is highlighted in a 1440 by 900 window", () => {
  // Measured in a browser: a box of 200 pixels, 100 of them suggestions. Under the map there is room for the question
  // alone, which left the suggestions no height while Tab still went to them.
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("ask-composer-picks") ? 100 : 200;
  });
  vi.stubGlobal("innerWidth", 1440);
  vi.stubGlobal("innerHeight", 900);
  render(
    <HighlightComposer name="Whole map" pick={() => ({ left: 266, top: 112, right: 848, bottom: 792 })} prefer="right"
      outlined={false} suggestions={["Invented one?", "Invented two?"]}
      bounds={() => ({ left: 0, top: 56, right: 1040, bottom: 900 })} stopAt={() => 1040}
      canAsk ask={() => {}} cancel={() => {}} />,
  );
  const box = screen.getByRole("dialog", { name: "Ask about Whole map" });
  expect(parseFloat(box.style.maxHeight)).toBeGreaterThanOrEqual(162);
  expect(parseFloat(box.style.top) + parseFloat(box.style.maxHeight)).toBeLessThanOrEqual(892);
});

it("takes a question of 500 characters with emoji in full, as the service counts them, and cuts one longer there", async () => {
  const user = userEvent.setup();
  const ask = vi.fn();
  vi.stubGlobal("innerWidth", 1440);
  render(
    <HighlightComposer name="B Main" pick={() => ({ left: 40, top: 100, right: 140, bottom: 200 })} prefer="right"
      outlined={false} suggestions={[]} bounds={() => ({ left: 0, top: 0, right: 1440, bottom: 640 })}
      stopAt={() => 1440} canAsk ask={ask} cancel={() => {}} />,
  );
  // Four emoji of two UTF-16 units each: 500 characters, 504 units.
  const question = "📍 A Main. 📍 B Site. 📍 Market. 📍 Spawn. ".padEnd(486, ".") + " Should we push B?";
  expect(Array.from(question)).toHaveLength(500);
  const field = screen.getByRole("textbox", { name: "Your question" });
  await user.click(field);
  await user.paste(question);
  await user.click(screen.getByRole("button", { name: "Send" }));
  expect(ask).toHaveBeenLastCalledWith(question);

  await user.clear(field);
  await user.paste(`${question} More words.`);
  expect(field).toHaveValue(question);
});

it("keeps a question of 500 characters whole when the coach writes at its start, as a field with a limit does", async () => {
  const user = userEvent.setup();
  vi.stubGlobal("innerWidth", 1440);
  render(
    <HighlightComposer name="B Main" pick={() => ({ left: 40, top: 100, right: 140, bottom: 200 })} prefer="right"
      outlined={false} suggestions={[]} bounds={() => ({ left: 0, top: 0, right: 1440, bottom: 640 })}
      stopAt={() => 1440} canAsk ask={() => {}} cancel={() => {}} />,
  );
  const question = "📍 A Main. 📍 B Site. 📍 Market. 📍 Spawn. ".padEnd(486, ".") + " Should we push B?";
  const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Your question" });
  await user.click(field);
  await user.paste(question);
  await user.type(field, "Coach, ", { initialSelectionStart: 0, initialSelectionEnd: 0 });
  expect(field).toHaveValue(question);
  expect(field.selectionStart).toBe(0);
});
