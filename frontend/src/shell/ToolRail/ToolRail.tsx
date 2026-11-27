import { useAppStore } from "@/store";
import { DEFAULT_TOOL_ID } from "@/store/toolSlice";
import { registeredTools, type ToolDefinition } from "./toolRegistry";
import { useToolShortcuts } from "./useToolShortcuts";
import styles from "./ToolRail.module.css";

/** Empty slots shown while no tool is registered, so the rail keeps its shape. */
const PLACEHOLDER_SLOTS = 4;

interface ToolRailProps {
  /** Defaults to every tool registered through `*.tool.tsx` files. */
  tools?: readonly ToolDefinition[];
}

export function ToolRail({ tools = registeredTools }: ToolRailProps) {
  const activeToolId = useAppStore((s) => s.activeToolId);
  const setActiveTool = useAppStore((s) => s.setActiveTool);
  useToolShortcuts(tools);

  return (
    <nav className={styles.rail} aria-label="Tools">
      {tools.length === 0 ? (
        <>
          <p className="visually-hidden">No tools yet</p>
          {Array.from({ length: PLACEHOLDER_SLOTS }, (_, i) => (
            <span key={i} className={styles.slot} aria-hidden="true" />
          ))}
        </>
      ) : (
        tools.map((tool) => {
          const active = tool.id === activeToolId;
          const tip = tool.shortcut ? `${tool.label} (${tool.shortcut.toUpperCase()})` : tool.label;
          return (
            <button
              key={tool.id}
              type="button"
              className={styles.tool}
              aria-pressed={active}
              aria-label={tool.label}
              title={tip}
              aria-keyshortcuts={tool.shortcut?.toUpperCase()}
              // Clicking the active tool again puts the default Select / pan tool back.
              onClick={() => setActiveTool(active ? DEFAULT_TOOL_ID : tool.id)}
            >
              {tool.icon}
            </button>
          );
        })
      )}
    </nav>
  );
}
