import { EmptyState } from "@/ui/EmptyState/EmptyState";
import styles from "./BoardStage.module.css";

export interface BoardStageProps {
  /** Pixel size of the board area, kept up to date by the shell. */
  width: number;
  height: number;
}

/**
 * PLACEHOLDER. C9-11 replaces this with the react-konva map stage and keeps this props contract: the stage fills
 * `width` x `height` and gets no other layout input from the shell.
 */
export function BoardStage({ width, height }: BoardStageProps) {
  return (
    <div className={styles.stage}>
      <div className={styles.grid} aria-hidden="true" />
      <EmptyState title="Map board" tag="C9-11 map stage">
        The map and everything drawn on it appear here.
      </EmptyState>
      <span className={styles.size} data-testid="board-size">
        {width} x {height} px
      </span>
    </div>
  );
}
