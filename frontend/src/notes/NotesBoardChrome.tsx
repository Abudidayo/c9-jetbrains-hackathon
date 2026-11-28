import { useEffect } from "react";
import { TOKEN_TOOL_ID } from "@/board/tokens/paletteStore";
import { useAppStore } from "@/store";
import { installBoardEffects } from "./boardEffects";
import { CopyReportChip, MomentBar } from "./MomentBar";
import { PinBadges } from "./PinBadges";
import { PinBar } from "./PinBar";
import styles from "./NotesBoardChrome.module.css";

/**
 * What the pinned notes add over the board, as one mount point for the shell: the pin bar (while items are selected),
 * the moment bar, and pin badges on selected pinned items. It also starts the store observers (pin new items, and
 * keeping hidden items out of the selection). It lets pointer events through except on its own controls.
 */
export function NotesBoardChrome() {
  useEffect(() => installBoardEffects(), []);
  // The token palette docks at the left while the Tokens tool is active: stay clear of it.
  const paletteOpen = useAppStore((state) => state.activeToolId === TOKEN_TOOL_ID);
  return (
    <div className={styles.chrome}>
      <PinBadges />
      <div className={`${styles.stack} ${paletteOpen ? styles.stackBesidePalette : ""}`}>
        <CopyReportChip />
        <PinBar />
        <MomentBar />
      </div>
    </div>
  );
}
