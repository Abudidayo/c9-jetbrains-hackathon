import type { ToolDefinition } from "@/shell/ToolRail/toolRegistry";

/**
 * The default tool. It does nothing with the pointer itself; it allows plain drag to pan the view, so the map can be
 * moved with the mouse, a pen or one finger. Tools that place or draw things leave `allowsPan` off.
 */
const selectTool: ToolDefinition = {
  id: "select",
  label: "Select / pan",
  order: 0,
  shortcut: "v",
  allowsPan: true,
  icon: (
    <svg viewBox="0 0 20 20" width="20" height="20" fill="none" aria-hidden="true">
      <path
        d="M5 3.5 15.5 9l-4.6 1.3L9.4 15 5 3.5Z"
        fill="currentColor"
        fillOpacity="0.18"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  ),
};

export default selectTool;
