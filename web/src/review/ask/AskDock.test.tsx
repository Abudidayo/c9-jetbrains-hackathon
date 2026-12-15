import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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
  dock.getBoundingClientRect = () => new DOMRect(588, 444, 104, 52);
  return { toggle, dock, button };
}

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
