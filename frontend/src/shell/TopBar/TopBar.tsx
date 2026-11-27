import { BoardMenu } from "@/board/persistence/BoardMenu";
import { ImportEntry } from "@/import/ImportEntry";
import { MapPicker } from "./MapPicker";
import { MatchSummary } from "./MatchSummary";
import { SideSwitch } from "./SideSwitch";
import styles from "./TopBar.module.css";

export function TopBar() {
  return (
    <header className={styles.bar}>
      <div className={styles.brand}>
        <svg className={styles.mark} viewBox="0 0 16 16" aria-hidden="true">
          <rect width="16" height="16" rx="4" fill="currentColor" />
          <path
            d="M4 12 8 4l4 8"
            fill="none"
            stroke="var(--color-bg)"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <h1 className={styles.name}>Motif Scout</h1>
      </div>
      <div className={styles.divider} aria-hidden="true" />
      <MatchSummary />
      <ImportEntry />
      <BoardMenu />
      <div className={styles.controls}>
        <MapPicker />
        <SideSwitch />
      </div>
    </header>
  );
}
