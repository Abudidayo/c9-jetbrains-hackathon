import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { RightPanel } from "./RightPanel";

describe("RightPanel", () => {
  it("shows Notes first and switches to Feedback on click", async () => {
    const user = userEvent.setup();
    render(<RightPanel />);
    expect(screen.getByRole("tab", { name: "Notes" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel", { name: "Notes" })).toBeVisible();
    await user.click(screen.getByRole("tab", { name: "Feedback" }));
    expect(screen.getByRole("tabpanel", { name: "Feedback" })).toBeVisible();
    expect(screen.queryByRole("tabpanel", { name: "Notes" })).not.toBeInTheDocument();
  });

  it("moves between tabs with the arrow keys, wrapping around, and supports Home and End", async () => {
    const user = userEvent.setup();
    render(<RightPanel />);
    screen.getByRole("tab", { name: "Notes" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Feedback" })).toHaveFocus();
    expect(screen.getByRole("tab", { name: "Feedback" })).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Notes" })).toHaveFocus();
    await user.keyboard("{End}");
    expect(screen.getByRole("tab", { name: "Feedback" })).toHaveFocus();
    await user.keyboard("{Home}");
    expect(screen.getByRole("tab", { name: "Notes" })).toHaveFocus();
  });

  it("keeps only the selected tab in the tab order", () => {
    render(<RightPanel />);
    expect(screen.getByRole("tab", { name: "Notes" })).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("tab", { name: "Feedback" })).toHaveAttribute("tabindex", "-1");
  });
});
