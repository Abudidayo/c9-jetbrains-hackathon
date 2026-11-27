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
  it("registers the default Select / pan tool and starts with it active", () => {
    expect(registeredTools.map((t) => t.id)).toContain("select");
    expect(useAppStore.getState().activeToolId).toBe("select");
    render(<ToolRail />);
    expect(screen.getByRole("button", { name: "Select / pan" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Select / pan" })).toHaveAttribute("title", "Select / pan (V)");
  });

  it("has an empty state while no tool is given", () => {
    render(<ToolRail tools={[]} />);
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
    expect(useAppStore.getState().activeToolId).toBe("select");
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
