import type { Note } from "@/contract/board-doc";
import type { GamePoint } from "@/maps";
import { useAppStore } from "@/store";
import { useDrawingStore } from "./drawingStore";
import { newItemId } from "./ids";
import { roundCoord } from "./simplify";

const ui = () => useDrawingStore.getState();

/** Opens the editor for a new note at a game point. A note not typed into never reaches the board. */
export function startNewNote(at: GamePoint): void {
  commitNoteEditor();
  ui().setNoteEditor({
    id: newItemId(),
    isNew: true,
    x: roundCoord(at.x),
    y: roundCoord(at.y),
    color: ui().color,
    text: "",
    original: "",
  });
}

/** Opens the editor on an existing note. Returns false when there is no such note. */
export function startEditingNote(id: string): boolean {
  const note = useAppStore
    .getState()
    .board?.items.find((item): item is Note => item.id === id && item.kind === "note");
  if (!note) return false;
  commitNoteEditor();
  ui().setNoteEditor({
    id,
    isNew: false,
    x: note.x,
    y: note.y,
    color: note.color,
    text: note.text,
    original: note.text,
  });
  return true;
}

export function setNoteEditorText(text: string): void {
  const editor = ui().noteEditor;
  if (editor) ui().setNoteEditor({ ...editor, text });
}

/**
 * Closes the editor and applies what was typed, as one undo step: a new note with text is added, an existing note is
 * changed, and a note left empty is removed (a new one is simply never created). Does nothing when the text is
 * unchanged. Called for Escape, clicking away and switching tools alike.
 */
export function commitNoteEditor(): void {
  const editor = ui().noteEditor;
  if (!editor) return;
  ui().setNoteEditor(null);
  const text = editor.text.replace(/\s+$/, "");
  const { addBoardItems, updateBoardItem, removeBoardItems } = useAppStore.getState();
  if (editor.isNew) {
    if (text.trim() === "") return;
    addBoardItems([
      { kind: "note", id: editor.id, text, x: editor.x, y: editor.y, color: editor.color, pin: null },
    ]);
  } else if (text.trim() === "") {
    removeBoardItems([editor.id]);
  } else if (text !== editor.original) {
    updateBoardItem(editor.id, (item) => (item.kind === "note" ? { ...item, text } : item));
  }
}
