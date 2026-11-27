import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { useAppStore } from "@/store";
import { ToolRail } from "./ToolRail";
import { registeredTools, sortTools, type ToolDefinition } from "./toolRegistry";

const tool = (id: string, order?: number): ToolDefinition => ({
  id,
  label: `Tool ${id}`,
  icon: <svg />,
  order,
});

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
});

describe("ToolRail", () => {
  it("has an empty state while no tool is registered", () => {
    expect(registeredTools).toEqual([]);
    render(<ToolRail />);
    expect(screen.getByRole("navigation", { name: "Tools" })).toHaveTextContent("No tools yet");
  });

  it("lists tools as toggle buttons and tracks the active one", async () => {
    const user = userEvent.setup();
    render(<ToolRail tools={[tool("arrow"), tool("pen")]} />);
    const arrow = screen.getByRole("button", { name: "Tool arrow" });
    expect(arrow).toHaveAttribute("aria-pressed", "false");
    await user.click(arrow);
    expect(useAppStore.getState().activeToolId).toBe("arrow");
    expect(arrow).toHaveAttribute("aria-pressed", "true");
    await user.click(arrow);
    expect(useAppStore.getState().activeToolId).toBeNull();
  });

  it("orders tools by `order`, then id", () => {
    expect(sortTools([tool("b"), tool("a", 200), tool("c", 1), tool("a2")]).map((t) => t.id)).toEqual([
      "c",
      "a2",
      "b",
      "a",
    ]);
  });
});
