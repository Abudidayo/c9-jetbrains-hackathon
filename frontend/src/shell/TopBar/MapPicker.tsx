import { useId, useState } from "react";
import { getMapById, listMaps, type MapInfo } from "@/maps";
import { resolveBoardMap, useBoardBootstrap } from "@/board/stage/useBoardMap";
import { useAppStore } from "@/store";
import { MapChangeDialog, type MapChangeChoice } from "./MapChangeDialog";
import styles from "./MapPicker.module.css";

/**
 * Chooses the board's map. An empty board switches at once; a board with items asks first (keep, clear or cancel).
 * A loaded match sets the map when the board is still empty (see `useBoardBootstrap`).
 */
export function MapPicker() {
  useBoardBootstrap();
  const id = useId();
  const board = useAppStore((state) => state.board);
  const setBoardMap = useAppStore((state) => state.setBoardMap);
  const [pending, setPending] = useState<MapInfo | null>(null);

  const current = resolveBoardMap(board);
  const itemCount = board?.items.length ?? 0;

  const choose = (choice: MapChangeChoice) => {
    if (pending && choice !== "cancel") setBoardMap(pending, { clearItems: choice === "clear" });
    setPending(null);
  };

  return (
    <div className={styles.picker}>
      <label htmlFor={id} className={styles.label}>
        Map
      </label>
      <div className={styles.selectWrap}>
        <select
          id={id}
          className={styles.select}
          value={current?.id ?? ""}
          data-testid="map-picker"
          onChange={(event) => {
            const next = getMapById(event.target.value);
            if (!next || next.id === current?.id) return;
            if (itemCount === 0) setBoardMap(next);
            else setPending(next);
          }}
        >
          {current ? null : (
            <option value="" disabled>
              {board?.map.name ?? "Select a map"}
            </option>
          )}
          {listMaps().map((map) => (
            <option key={map.id} value={map.id}>
              {map.name}
            </option>
          ))}
        </select>
        <svg className={styles.chevron} viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <path
            d="m3 4.5 3 3 3-3"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
      {pending ? (
        <MapChangeDialog
          fromMap={current?.name ?? board?.map.name ?? "the current map"}
          toMap={pending.name}
          itemCount={itemCount}
          onChoose={choose}
        />
      ) : null}
    </div>
  );
}
