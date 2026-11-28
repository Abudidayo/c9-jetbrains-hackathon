import { BoardDrawingChrome } from "@/board/drawing/BoardDrawingChrome";
import { BoardStage } from "@/board/stage/BoardStage";
import { TokenPalette } from "@/board/tokens/TokenPalette";
import { NotesBoardChrome } from "@/notes/NotesBoardChrome";
import { useElementSize } from "@/shell/hooks/useElementSize";
import styles from "./BoardArea.module.css";

/**
 * The centre region. It fills all remaining space and measures itself, so the stage always gets exact pixel
 * dimensions. The stage is absolutely positioned inside, so its own size can never feed back into the measurement.
 */
export function BoardArea() {
  const { ref, width, height } = useElementSize<HTMLElement>();
  return (
    <main className={styles.area} ref={ref} aria-label="Board">
      <div className={styles.stage}>
        {width > 0 && height > 0 ? <BoardStage width={width} height={height} /> : null}
      </div>
      <BoardDrawingChrome />
      <TokenPalette />
      <NotesBoardChrome />
    </main>
  );
}
