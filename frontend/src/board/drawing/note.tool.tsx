import type { Point } from "@/board/stage/viewMath";
import type { ToolDefinition } from "@/shell/ToolRail/toolRegistry";
import { NoteIcon } from "./icons";
import { startEditingNote, startNewNote } from "./noteEditing";
import { DRAG_THRESHOLD_PX } from "./strokeSizing";

let pressedAt: Point | null = null;

/** Click to place a note and type into it; click a note to edit it. A drag places nothing. */
const noteTool: ToolDefinition = {
  id: "note",
  label: "Text note",
  shortcut: "n",
  order: 25,
  icon: <NoteIcon />,
  cursor: "text",
  onPointerDown(e) {
    pressedAt = e.screen;
  },
  onPointerMove(e) {
    if (pressedAt && (e.buttons & 1) === 0) pressedAt = null;
  },
  onPointerUp(e) {
    const start = pressedAt;
    pressedAt = null;
    if (!start || Math.hypot(e.screen.x - start.x, e.screen.y - start.y) > DRAG_THRESHOLD_PX) return;
    if (e.target && startEditingNote(e.target.itemId)) return;
    startNewNote(e.game);
  },
  onPointerCancel() {
    pressedAt = null;
  },
};

export default noteTool;
