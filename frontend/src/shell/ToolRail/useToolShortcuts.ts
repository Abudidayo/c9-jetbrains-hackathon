import { useEffect } from "react";
import { isTypingTarget } from "@/shell/hooks/isTypingTarget";
import { useAppStore } from "@/store";
import type { ToolDefinition } from "./toolRegistry";

/** The tool a key press selects, or undefined. Case-insensitive; only a bare key (no Ctrl, Cmd or Alt). */
export function toolForShortcut(
  tools: readonly ToolDefinition[],
  event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "target">,
): ToolDefinition | undefined {
  if (event.ctrlKey || event.metaKey || event.altKey || isTypingTarget(event.target)) return undefined;
  if (event.key.length !== 1) return undefined;
  const key = event.key.toLowerCase();
  return tools.find((tool) => tool.shortcut?.toLowerCase() === key);
}

/** Selects the tool whose `shortcut` was pressed. Does nothing while typing in a field. */
export function useToolShortcuts(tools: readonly ToolDefinition[]): void {
  const setActiveTool = useAppStore((state) => state.setActiveTool);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const tool = toolForShortcut(tools, event);
      if (!tool) return;
      event.preventDefault();
      setActiveTool(tool.id);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [tools, setActiveTool]);
}
