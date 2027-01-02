import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { AskDock } from "./AskDock";

afterEach(cleanup);

function setup() {
  const toggle = vi.fn();
  const { container } = render(
    <AskDock ref={null} toggle={toggle} open={false}><button>Camera</button></AskDock>,
  );
  const button = screen.getByRole("button", { name: "Ask little homie" });
  const dock = button.parentElement!;
  container.getBoundingClientRect = () => new DOMRect(100, 100, 600, 500);
  // Where it stands aside to is drawn on top of its place.
  dock.getBoundingClientRect = () => {
    const [x = 0, y = 0] = dock.style.translate.split(" ").map(value => parseFloat(value) || 0);
    return new DOMRect(588 + x, 444 + y, 104, 52);
  };
  return { container, toggle, dock, button };
}
const shownAt = (dock: HTMLElement) => dock.style.transform + dock.style.translate;

it("keeps little homie and the camera inside the map without opening Ask after a drag", async () => {
  const { toggle, dock, button } = setup();
  const pointer = { pointerId: 8, button: 0 };
  fireEvent.pointerDown(button, { ...pointer, clientX: 640, clientY: 470 });
  fireEvent.pointerMove(button, { ...pointer, clientX: 20, clientY: 750 });
  fireEvent.pointerUp(button, pointer);
  fireEvent.click(button, { detail: 1 });
  expect(dock.style.transform).toEqual("translate(0%, -100%)");
  expect(toggle).not.toHaveBeenCalled();
  await userEvent.click(button);
  expect(toggle).toHaveBeenCalledOnce();
});

it("uses arrow keys to move, Home to reset and Enter to open Ask", async () => {
  const { toggle, dock, button } = setup();
  button.focus();
  const user = userEvent.setup();
  await user.keyboard("{ArrowLeft}");
  expect(dock.style.transform).not.toBe("");
  await user.keyboard("{Home}");
  expect(dock.style.transform).toBe("");
  await user.keyboard("{Enter}");
  expect(toggle).toHaveBeenCalledOnce();
});

const doing = () => document.querySelector(".little-homie")!.getAttribute("data-state");

it("is held while dragged, lands when let go, and then rests", () => {
  vi.useFakeTimers();
  try {
    const { dock, button } = setup();
    const pointer = { pointerId: 8, button: 0 };
    expect(doing()).toBe("idle");
    fireEvent.pointerDown(button, { ...pointer, clientX: 640, clientY: 470 });
    fireEvent.pointerMove(button, { ...pointer, clientX: 642, clientY: 470 });
    expect(doing()).toBe("idle");
    fireEvent.pointerMove(button, { ...pointer, clientX: 500, clientY: 400 });
    expect(doing()).toBe("held");
    expect(dock).toHaveAttribute("data-held");
    fireEvent.pointerUp(button, pointer);
    expect(doing()).toBe("landing");
    act(() => { vi.advanceTimersByTime(700); });
    expect(doing()).toBe("idle");
  } finally { vi.useRealTimers(); }
});

it("shows hover under the pointer, and what it does for the coach before that", () => {
  const { container, rerender } = render(<AskDock ref={null} toggle={vi.fn()} open={false}>{null}</AskDock>);
  fireEvent.pointerEnter(container.querySelector(".ask-dock")!);
  expect(doing()).toBe("hover");
  rerender(<AskDock ref={null} toggle={vi.fn()} open={false} state="thinking">{null}</AskDock>);
  expect(doing()).toBe("thinking");
  rerender(<AskDock ref={null} toggle={vi.fn()} open={false}>{null}</AskDock>);
  fireEvent.pointerLeave(container.querySelector(".ask-dock")!);
  expect(doing()).toBe("idle");
});

it("sleeps after a while with nothing happening, and wakes for a key or a pointer that comes near", () => {
  vi.useFakeTimers();
  try {
    const { container } = render(<AskDock ref={null} toggle={vi.fn()} open={false}>{null}</AskDock>);
    container.querySelector<HTMLElement>(".ask-dock")!.getBoundingClientRect = () => new DOMRect(600, 400, 140, 52);
    const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
    wait(24_000);
    fireEvent.pointerMove(window, { clientX: 10, clientY: 10 });
    wait(24_000);
    expect(doing()).toBe("idle");
    wait(1_000);
    expect(doing()).toBe("sleeping");
    fireEvent.pointerMove(window, { clientX: 10, clientY: 10 });
    expect(doing()).toBe("sleeping");
    fireEvent.pointerMove(window, { clientX: 640, clientY: 380 });
    expect(doing()).toBe("idle");
    wait(25_000);
    expect(doing()).toBe("sleeping");
    fireEvent.keyDown(window, { key: "a" });
    expect(doing()).toBe("idle");
  } finally { vi.useRealTimers(); }
});

it("moves off a control that appears where it stands", async () => {
  const { container, dock } = setup();
  const retry = document.createElement("button");
  retry.getBoundingClientRect = () => new DOMRect(600, 460, 80, 30);
  container.append(retry);
  await vi.waitFor(() => expect(dock.style.translate).not.toBe(""));
});

it("goes back to where the coach put it once the control in the way has gone", async () => {
  const { container, dock, button } = setup();
  const pointer = { pointerId: 8, button: 0 };
  fireEvent.pointerDown(button, { ...pointer, clientX: 640, clientY: 470 });
  fireEvent.pointerMove(button, { ...pointer, clientX: 600, clientY: 440 });
  fireEvent.pointerUp(button, pointer);
  const put = dock.style.transform;
  expect(put).not.toBe("");
  // A list opened on the map, over where little homie stands.
  const list = document.createElement("div");
  const item = document.createElement("button");
  item.getBoundingClientRect = () => new DOMRect(560, 430, 160, 60);
  list.append(item);
  container.append(list);
  await vi.waitFor(() => expect(dock.style.translate).not.toBe(""));
  expect(dock.style.transform).toBe(put);
  list.remove();
  await vi.waitFor(() => expect(dock.style.translate).toBe(""));
  expect(dock.style.transform).toBe(put);
});

it("does nothing when the map changes size as the dock is taken away", () => {
  // jsdom has no ResizeObserver. A browser can still tell of a change while the dock goes, as this one does.
  let resized = () => {};
  vi.stubGlobal("ResizeObserver", class {
    constructor(told: () => void) { resized = told; }
    observe() {}
    disconnect() {}
  });
  try {
    setup();
    cleanup();
    expect(resized).not.toThrow();
  } finally { vi.unstubAllGlobals(); }
});

it("moves off a control at its resting place when Home puts it back there", async () => {
  const { container, dock, button } = setup();
  button.focus();
  const user = userEvent.setup();
  await user.keyboard("{ArrowUp}");
  const retry = document.createElement("button");
  retry.getBoundingClientRect = () => new DOMRect(600, 460, 80, 30);
  // Inside an SVG first, where it is not one of the map's controls.
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.append(retry);
  container.append(svg);
  await user.keyboard("{Home}");
  expect(shownAt(dock)).toBe("");
  await user.keyboard("{ArrowUp}");
  svg.replaceWith(retry);
  await user.keyboard("{Home}");
  await vi.waitFor(() => expect(shownAt(dock)).not.toBe(""));
});

it("listens towards Ask when it is open, or else towards the middle of the map", () => {
  // The sound waves are on the side it faces.
  const facesLeft = () => document.querySelector(".little-homie g")!.getAttribute("transform")!.startsWith("translate(-");
  const { container, rerender } = render(<AskDock ref={null} toggle={vi.fn()} open={false} state="listening">{null}</AskDock>);
  expect(facesLeft()).toBe(true);
  // From the left half of the map, the middle is on its right.
  container.getBoundingClientRect = () => new DOMRect(0, 0, 600, 500);
  container.querySelector<HTMLElement>(".ask-dock")!.getBoundingClientRect = () => new DOMRect(100, 200, 104, 52);
  fireEvent.keyDown(screen.getByRole("button", { name: "Ask little homie" }), { key: "ArrowLeft" });
  expect(facesLeft()).toBe(false);
  fireEvent.keyDown(screen.getByRole("button", { name: "Ask little homie" }), { key: "Home" });
  expect(facesLeft()).toBe(true);
  rerender(<AskDock ref={null} toggle={vi.fn()} open state="listening">{null}</AskDock>);
  expect(facesLeft()).toBe(false);
});

it("moves off a control that appeared where it is let go", async () => {
  const { container, dock, button } = setup();
  const pointer = { pointerId: 8, button: 0 };
  fireEvent.pointerDown(button, { ...pointer, clientX: 640, clientY: 470 });
  fireEvent.pointerMove(button, { ...pointer, clientX: 634, clientY: 470 });
  const retry = document.createElement("button");
  retry.getBoundingClientRect = () => new DOMRect(600, 460, 80, 30);
  container.append(retry);
  await act(async () => undefined);
  const carried = shownAt(dock);
  fireEvent.pointerUp(button, pointer);
  await vi.waitFor(() => expect(shownAt(dock)).not.toBe(carried));
});
