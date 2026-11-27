import { useAppStore } from "@/store";
import { registeredTools, type ToolDefinition } from "./toolRegistry";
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
          return (
            <button
              key={tool.id}
              type="button"
              className={styles.tool}
              aria-pressed={active}
              aria-label={tool.label}
              title={tool.label}
              onClick={() => setActiveTool(active ? null : tool.id)}
            >
              {tool.icon}
            </button>
          );
        })
      )}
    </nav>
  );
}
