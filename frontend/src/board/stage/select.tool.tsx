import { createSelectBehavior } from "@/board/drawing/selectBehavior";
import type { ToolDefinition } from "@/shell/ToolRail/toolRegistry";

const behavior = createSelectBehavior();

/**
 * The default tool: select, move and pan. A plain drag on empty map pans the view (so the map can be moved with the
 * mouse, a pen or one finger); clicking items selects them and dragging a selected item moves it. The behaviour is in
 * `src/board/drawing/selectBehavior.ts`.
 *
 * `allowsPan` and `cursor` are getters because they depend on the moment: Shift + drag on empty map draws a selection
 * rectangle instead of panning, and the cursor shows "move" over an item.
 */
const selectTool: ToolDefinition = {
  id: "select",
  label: "Select / pan",
  order: 0,
  shortcut: "v",
  get allowsPan() {
    return behavior.allowsPan();
  },
  get cursor() {
    return behavior.cursor();
  },
  onPointerDown: behavior.onPointerDown,
  onPointerMove: behavior.onPointerMove,
  onPointerUp: behavior.onPointerUp,
  onPointerCancel: behavior.onPointerCancel,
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
