import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ReviewTip } from "./ReviewTip";

afterEach(cleanup);

it("uses the Escape that closes it, so nothing else closes on the same key", () => {
  render(<ReviewTip className="tip" round={3} text="Lost the pistol round">0 - 1</ReviewTip>);
  const words = screen.getByText("0 - 1");
  fireEvent.click(words);
  expect(screen.getByText("Lost the pistol round")).toBeInTheDocument();
  // False when something used the key.
  expect(fireEvent.keyDown(words, { key: "Escape" })).toBe(false);
  expect(screen.queryByText("Lost the pistol round")).toBeNull();
  expect(fireEvent.keyDown(words, { key: "Escape" })).toBe(true);
});
