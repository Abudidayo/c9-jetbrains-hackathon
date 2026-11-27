import type { ReactNode } from "react";

export interface ToolDefinition {
  /** Stable id, stored in `activeToolId`. */
  id: string;
  /** Accessible name and tooltip. */
  label: string;
  /** A 20x20 icon (inline SVG using `currentColor`). */
  icon: ReactNode;
  /** Lower comes first. Ties are broken by id. */
  order?: number;
}

/**
 * Tools register themselves by adding a file named `*.tool.tsx` anywhere under `src/` with a default export of type
 * `ToolDefinition`. The rail picks them up here, so two tickets adding tools never edit the same file.
 */
const modules = import.meta.glob<{ default: ToolDefinition }>("/src/**/*.tool.tsx", { eager: true });

export function sortTools(tools: readonly ToolDefinition[]): ToolDefinition[] {
  return [...tools].sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || a.id.localeCompare(b.id));
}

export const registeredTools: ToolDefinition[] = sortTools(Object.values(modules).map((m) => m.default));
