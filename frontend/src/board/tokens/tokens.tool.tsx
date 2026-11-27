import type { BoardPointerEvent } from "@/board/stage/boardPointer";
import type { ToolDefinition } from "@/shell/ToolRail/toolRegistry";
import { placeToken } from "./placement";
import { TOKEN_TOOL_ID, usePaletteStore } from "./paletteStore";

/** A press that moves further than this (screen px) is a pan, not a click. */
const CLICK_SLOP_PX = 6;

let pressedAt: { x: number; y: number } | null = null;

/**
 * The Tokens tool: opens the palette (`TokenPalette`, mounted by BoardArea). With an item armed, a click on the map
 * places it and the tool stays armed; a drag still pans the map.
 */
const tokensTool: ToolDefinition = {
  id: TOKEN_TOOL_ID,
  label: "Tokens",
  order: 20,
  shortcut: "t",
  allowsPan: true,
  get cursor() {
    return usePaletteStore.getState().armed ? "crosshair" : undefined;
  },
  icon: (
    <svg viewBox="0 0 20 20" width="20" height="20" fill="none" aria-hidden="true">
      <circle cx="10" cy="10" r="6.5" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="10" cy="8" r="2" fill="currentColor" />
      <path
        d="M6.2 14c.6-2 2-3 3.8-3s3.2 1 3.8 3"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  ),
  onPointerDown: (e: BoardPointerEvent) => {
    pressedAt = e.screen;
  },
  onPointerUp: (e: BoardPointerEvent) => {
    const start = pressedAt;
    pressedAt = null;
    const { armed, side } = usePaletteStore.getState();
    if (!armed || !start) return;
    if (Math.hypot(e.screen.x - start.x, e.screen.y - start.y) > CLICK_SLOP_PX) return;
    placeToken(armed, side, e.game);
  },
  onPointerCancel: () => {
    pressedAt = null;
  },
};

export default tokensTool;
