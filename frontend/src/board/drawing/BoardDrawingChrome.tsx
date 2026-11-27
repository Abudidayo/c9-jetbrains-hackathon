import { BoardSummary } from "./BoardSummary";
import { NoteEditor } from "./NoteEditor";
import { StyleBar } from "./StyleBar";
import { useSelectionKeyboard } from "./useSelectionKeyboard";
import styles from "./BoardDrawingChrome.module.css";

/**
 * What the drawing tools put over the board, as one mount point for the shell: the style and undo bar, the inline note
 * editor and the selection keyboard. It lets pointer events through except on its own controls.
 */
export function BoardDrawingChrome() {
  useSelectionKeyboard();
  return (
    <div className={styles.chrome}>
      <StyleBar />
      <NoteEditor />
      <BoardSummary />
    </div>
  );
}
