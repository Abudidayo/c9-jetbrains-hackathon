import { useEffect, useLayoutEffect, useRef } from "react";
import { useAppStore } from "@/store";
import { useDrawingStore } from "./drawingStore";
import { commitNoteEditor, setNoteEditorText } from "./noteEditing";
import {
  NOTE_FONT_FAMILY,
  NOTE_FONT_SIZE,
  NOTE_LINE_HEIGHT,
  NOTE_MAX_TEXT_WIDTH,
  NOTE_PAD_X,
  NOTE_PAD_Y,
  NOTE_RADIUS,
  measureNote,
} from "./noteMetrics";
import { getBoardProjection } from "./projection";
import { haloColor, textColorOn } from "./strokeSizing";
import styles from "./NoteEditor.module.css";

/**
 * The inline text editor for a note: a textarea laid over the canvas exactly where the label is (the label is hidden
 * while it is open). Enter is a new line; Escape, Ctrl / Cmd + Enter or clicking away commits. Empty text deletes the
 * note. It follows the map if the view moves while it is open.
 */
export function NoteEditor() {
  const editor = useDrawingStore((state) => state.noteEditor);
  // The position depends on the view, the map and the side: subscribe so a pan, zoom or flip moves the editor.
  useAppStore((state) => state.view);
  useAppStore((state) => state.board?.orientation);
  useAppStore((state) => state.board?.map);
  const ref = useRef<HTMLTextAreaElement>(null);

  const id = editor?.id;
  useLayoutEffect(() => {
    const field = ref.current;
    if (!field) return;
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
  }, [id]);

  // Clicking anywhere else commits. The stage keeps focus from moving (it handles the press itself), so a blur is not
  // enough: this runs before the press reaches the active tool, which then sees the finished board.
  useEffect(() => {
    if (!id) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target !== ref.current) commitNoteEditor();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, [id]);

  const projection = editor ? getBoardProjection() : null;
  if (!editor || !projection) return null;
  const at = projection.toScreen(editor);
  const { lines, width: labelWidth, height } = measureNote(editor.text);
  // Once a line wraps, the editor takes the full wrap width so the browser breaks lines where the label will.
  const wrapped = lines.length > editor.text.split("\n").length;
  const width = wrapped ? NOTE_MAX_TEXT_WIDTH + NOTE_PAD_X * 2 : labelWidth;

  return (
    <textarea
      key={editor.id}
      ref={ref}
      className={styles.editor}
      aria-label="Note text"
      placeholder="Note"
      spellCheck={false}
      rows={1}
      value={editor.text}
      data-testid="note-editor"
      style={{
        left: at.x,
        top: at.y,
        width,
        height,
        padding: `${NOTE_PAD_Y}px ${NOTE_PAD_X}px`,
        borderRadius: NOTE_RADIUS,
        fontFamily: NOTE_FONT_FAMILY,
        fontSize: NOTE_FONT_SIZE,
        lineHeight: `${NOTE_LINE_HEIGHT}px`,
        background: editor.color,
        color: textColorOn(editor.color),
        outlineColor: haloColor(editor.color),
        caretColor: textColorOn(editor.color),
      }}
      onChange={(event) => setNoteEditorText(event.target.value)}
      onBlur={commitNoteEditor}
      onKeyDown={(event) => {
        if (event.key === "Escape" || (event.key === "Enter" && (event.metaKey || event.ctrlKey))) {
          event.preventDefault();
          commitNoteEditor();
        }
      }}
    />
  );
}
