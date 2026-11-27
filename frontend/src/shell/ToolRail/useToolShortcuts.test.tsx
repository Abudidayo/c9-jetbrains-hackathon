import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { useAppStore } from "@/store";
import { ToolRail } from "./ToolRail";
import type { ToolDefinition } from "./toolRegistry";
import { resolveTool } from "./toolRegistry";
import { toolForShortcut } from "./useToolShortcuts";

const tools: ToolDefinition[] = [
  { id: "select", label: "Select", icon: null, shortcut: "v" },
  { id: "arrow", label: "Arrow", icon: null, shortcut: "A" },
  { id: "plain", label: "Plain", icon: null },
];

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
});

describe("tool shortcuts", () => {
  it("selects the tool whose letter was pressed, ignoring case", async () => {
    const user = userEvent.setup();
    render(<ToolRail tools={tools} />);
    await user.keyboard("a");
    expect(useAppStore.getState().activeToolId).toBe("arrow");
    await user.keyboard("V");
    expect(useAppStore.getState().activeToolId).toBe("select");
  });

  it("shows the letter in the tooltip and as the key shortcut", () => {
    render(<ToolRail tools={tools} />);
    const arrow = screen.getByRole("button", { name: "Arrow" });
    expect(arrow).toHaveAttribute("title", "Arrow (A)");
    expect(arrow).toHaveAttribute("aria-keyshortcuts", "A");
    expect(screen.getByRole("button", { name: "Plain" })).toHaveAttribute("title", "Plain");
  });

  it("ignores keys typed in a field, and keys with Ctrl, Cmd or Alt", async () => {
    const user = userEvent.setup();
    render(
      <>
        <input aria-label="note" />
        <ToolRail tools={tools} />
      </>,
    );
    await user.click(screen.getByLabelText("note"));
    await user.keyboard("a");
    expect(useAppStore.getState().activeToolId).toBe("select");
    expect(
      toolForShortcut(tools, { key: "a", ctrlKey: true, metaKey: false, altKey: false, target: null }),
    ).toBeUndefined();
    expect(
      toolForShortcut(tools, { key: "a", ctrlKey: false, metaKey: true, altKey: false, target: null }),
    ).toBeUndefined();
    expect(
      toolForShortcut(tools, { key: "Enter", ctrlKey: false, metaKey: false, altKey: false, target: null }),
    ).toBeUndefined();
  });
});

describe("resolveTool", () => {
  it("falls back to the default Select tool for null or an unknown id", () => {
    expect(resolveTool(null, tools)?.id).toBe("select");
    expect(resolveTool("ghost", tools)?.id).toBe("select");
    expect(resolveTool("arrow", tools)?.id).toBe("arrow");
    expect(resolveTool("arrow", [])).toBeUndefined();
  });
});
