import type { ReactNode } from "react";
import type { BoardPointerTool } from "@/board/stage/boardPointer";
import { DEFAULT_TOOL_ID } from "@/store/toolSlice";

export interface ToolDefinition extends BoardPointerTool {
  /** Stable id, stored in `activeToolId`. */
  id: string;
  /** Accessible name and tooltip. */
  label: string;
  /** A 20x20 icon (inline SVG using `currentColor`). */
  icon: ReactNode;
  /** Lower comes first. Ties are broken by id. */
  order?: number;
  /** One letter that activates the tool (case-insensitive), shown in the tooltip. Ignored while typing in a field. */
  shortcut?: string;
}

/**
 * Tools register themselves by adding a file named `*.tool.tsx` anywhere under `src/` with a default export of type
 * `ToolDefinition`. The rail picks them up here, so two tickets adding tools never edit the same file. A tool that
 * handles pointer input adds `onPointer*`, `cursor` and `allowsPan` (see `board/stage/README.md`); the stage forwards
 * events to the active tool only.
 */
const modules = import.meta.glob<{ default: ToolDefinition }>("/src/**/*.tool.tsx", { eager: true });

export function sortTools(tools: readonly ToolDefinition[]): ToolDefinition[] {
  return [...tools].sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || a.id.localeCompare(b.id));
}

export const registeredTools: ToolDefinition[] = sortTools(Object.values(modules).map((m) => m.default));

/** The active tool: the one with this id, else the default Select / pan tool, else none. */
export function resolveTool(
  activeToolId: string | null,
  tools: readonly ToolDefinition[] = registeredTools,
): ToolDefinition | undefined {
  return tools.find((tool) => tool.id === activeToolId) ?? tools.find((tool) => tool.id === DEFAULT_TOOL_ID);
}
