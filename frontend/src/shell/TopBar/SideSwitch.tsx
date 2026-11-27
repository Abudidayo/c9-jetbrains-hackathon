import { getOrientation } from "@/maps";
import { resolveBoardMap, sideOf } from "@/board/stage/useBoardMap";
import type { BoardOrientation } from "@/store/boardSlice";
import { useAppStore } from "@/store";
import styles from "./SideSwitch.module.css";

const SIDES: readonly { value: BoardOrientation; label: string }[] = [
  { value: "attack", label: "Attack" },
  { value: "defense", label: "Defense" },
];

/**
 * Which side the map is drawn from: that side's spawn is at the bottom. Changes the board's `orientation`; the stage
 * turns the view to match. Disabled for a map whose callouts do not say where the spawns are.
 */
export function SideSwitch() {
  const board = useAppStore((state) => state.board);
  const setOrientation = useAppStore((state) => state.setBoardOrientation);
  const map = resolveBoardMap(board);
  const canFlip = map ? getOrientation(map, sideOf("attack")).derivedFromSpawns : false;
  const current = board?.orientation ?? "attack";

  return (
    <div
      className={styles.group}
      role="radiogroup"
      aria-label="View from side"
      title={
        canFlip
          ? "Draw the map from this side's spawn"
          : "This map has no spawn callouts, so it cannot be flipped"
      }
    >
      {SIDES.map(({ value, label }) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={current === value}
          className={styles.option}
          disabled={!canFlip}
          onClick={() => setOrientation(value)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
