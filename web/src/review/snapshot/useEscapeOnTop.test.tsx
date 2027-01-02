import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { useEscapeOnTop } from "./useEscapeOnTop";

afterEach(cleanup);

function Note({ close }: { close: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEscapeOnTop(box, close);
  return <div ref={box} role="dialog"><textarea aria-label="Note" /></div>;
}

it("closes the box that has the keyboard, also beside a pop-up that hears only its own keys", () => {
  const close = vi.fn();
  // The heat map's games stay open when the coach goes back to the note.
  render(<><Note close={close} /><div role="dialog" aria-label="Games" tabIndex={-1} /></>);
  fireEvent.keyDown(screen.getByRole("dialog", { name: "Games" }), { key: "Escape" });
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(close).not.toHaveBeenCalled();
  fireEvent.keyDown(screen.getByRole("textbox", { name: "Note" }), { key: "Escape" });
  expect(close).toHaveBeenCalledOnce();
});

it("leaves the key to a pop-up that hears it everywhere", () => {
  const close = vi.fn();
  render(<><Note close={close} /><div className="review-pop" role="dialog" aria-label="Settings" /></>);
  fireEvent.keyDown(screen.getByRole("textbox", { name: "Note" }), { key: "Escape" });
  expect(close).not.toHaveBeenCalled();
});
