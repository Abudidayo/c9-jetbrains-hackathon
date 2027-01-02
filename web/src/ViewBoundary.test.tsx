import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ViewBoundary } from "./ViewBoundary";

afterEach(cleanup);

it("keeps the other views open and asks for a fresh answer before trying again", () => {
  let fails = true;
  function View() {
    if (fails) throw new Error("Invented render failure");
    return <p>Economy chart</p>;
  }
  const retry = vi.fn(() => { fails = false; });
  render(<>
    <button type="button">Replay</button>
    <ViewBoundary onRetry={retry}><View /></ViewBoundary>
  </>, { onCaughtError: () => {} });

  expect(screen.getByRole("button", { name: "Replay" })).toBeEnabled();
  expect(screen.getByRole("alert")).toHaveClass("form-notice", "form-error");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(retry).toHaveBeenCalledOnce();
  expect(screen.getByText("Economy chart")).toBeVisible();
});
