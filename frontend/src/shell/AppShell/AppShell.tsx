import { useBoardPersistence } from "@/board/persistence/useBoardPersistence";
import { useBoardHistoryShortcuts } from "@/board/history/useBoardHistoryShortcuts";
import { useRestoreMatchOnStart } from "@/import/useRestoreMatchOnStart";
import { BoardArea } from "@/shell/BoardArea/BoardArea";
import { Footer } from "@/shell/Footer/Footer";
import { RightPanel } from "@/shell/RightPanel/RightPanel";
import { ToolRail } from "@/shell/ToolRail/ToolRail";
import { TopBar } from "@/shell/TopBar/TopBar";
import { TimelineStrip } from "@/playback/TimelineStrip/TimelineStrip";
import styles from "./AppShell.module.css";

/**
 * The page layout. Each region is its own component in its own folder; this file only places them on the grid, so
 * tickets replace a region's contents without touching the layout.
 */
export function AppShell() {
  useBoardHistoryShortcuts();
  useBoardPersistence();
  useRestoreMatchOnStart(); // reopens the last match; effects run children first, so App's sample loader finds it started
  return (
    <div className={styles.shell}>
      <div className={styles.top}>
        <TopBar />
      </div>
      <div className={styles.rail}>
        <ToolRail />
      </div>
      <div className={styles.board}>
        <BoardArea />
      </div>
      <div className={styles.timeline}>
        <TimelineStrip />
      </div>
      <div className={styles.panel}>
        <RightPanel />
      </div>
      <div className={styles.footer}>
        <Footer />
      </div>
    </div>
  );
}
