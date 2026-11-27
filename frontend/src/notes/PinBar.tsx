import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { getRoundEndMs } from "@/playback/engine/roundIndex";
import { useAppStore } from "@/store";
import { PinFilledIcon, PinIcon } from "./icons";
import {
  PIN_WINDOW_CHOICES,
  WHOLE_ROUND,
  describeMoment,
  isWholeRound,
  type PinData,
  type PinWindowChoice,
} from "./pin";
import { pinItems, pinTarget, roundIndexOfNumber, setPinWindow, unpinItems } from "./pinActions";
import styles from "./NotesBoardChrome.module.css";

/** The slice of the pin target the bar needs, as primitives so the store can compare it cheaply. */
function selectTarget(state: Parameters<typeof pinTarget>[0]) {
  const target = pinTarget(state);
  return target.ok
    ? { ok: true as const, round: target.moment.roundNumber, tMs: Math.round(target.moment.tMs), reason: "" }
    : { ok: false as const, round: 0, tMs: 0, reason: target.reason };
}

/**
 * The bar that appears while items are selected: pin them to the moment on screen (or unpin them) and choose how long
 * they stay visible around it. Every change is one undo step.
 */
export function PinBar() {
  const selectedIds = useAppStore((state) => state.selectedItemIds);
  const items = useAppStore((state) => state.board?.items);
  const match = useAppStore((state) => state.match);
  const roundIndex = useAppStore((state) => state.roundIndex);
  const target = useAppStore(useShallow(selectTarget));

  const selected = useMemo(() => {
    const ids = new Set(selectedIds);
    return (items ?? []).filter((item) => ids.has(item.id));
  }, [items, selectedIds]);

  if (selected.length === 0) return null;

  const pins = selected.flatMap((item) => (item.pin ? [item.pin] : []));
  const allPinned = pins.length === selected.length;
  const first = pins[0];
  const sameMoment =
    first !== undefined && pins.every((pin) => pin.round === first.round && pin.t_ms === first.t_ms);
  const roundEnd = (pin: PinData) =>
    match ? getRoundEndMs(match, roundIndexOfNumber(match, pin.round, roundIndex)) : 0;
  const isChosen = (choice: PinWindowChoice) =>
    pins.length > 0 &&
    pins.every((pin) =>
      choice === WHOLE_ROUND
        ? isWholeRound(pin, roundEnd(pin))
        : pin.window_ms === choice && !isWholeRound(pin, roundEnd(pin)),
    );
  const atThisMoment =
    sameMoment &&
    first !== undefined &&
    target.ok &&
    first.round === target.round &&
    first.t_ms === target.tMs;

  const ids = selected.map((item) => item.id);
  const noun = selected.length === 1 ? "item" : `${selected.length} items`;
  const toggleTitle = allPinned
    ? `Make ${selected.length === 1 ? "it" : "them"} always visible again`
    : target.ok
      ? `Show ${selected.length === 1 ? "it" : "them"} only around round ${target.round}, ${Math.floor(target.tMs / 60000)}:${String(Math.floor(target.tMs / 1000) % 60).padStart(2, "0")}`
      : target.reason;

  return (
    <div className={styles.bar} role="toolbar" aria-label="Pin selection to a moment" data-testid="pin-bar">
      <button
        type="button"
        className={`${styles.toggle} ${allPinned ? styles.toggleOn : ""}`}
        aria-pressed={allPinned}
        disabled={!allPinned && !target.ok}
        title={toggleTitle}
        data-testid="pin-toggle"
        onClick={() => (allPinned ? unpinItems(ids) : pinItems(ids))}
      >
        {allPinned ? <PinFilledIcon /> : <PinIcon />}
        Pin to this moment
      </button>

      {pins.length > 0 ? (
        <>
          <span className={styles.rule} aria-hidden="true" />
          <span className={styles.moment} data-testid="pin-moment">
            {sameMoment && first ? describeMoment(first) : "Several moments"}
            {!allPinned ? (
              <span className={styles.faint}>{` (${pins.length} of ${selected.length} pinned)`}</span>
            ) : null}
          </span>
          {!atThisMoment && target.ok ? (
            <button
              type="button"
              className={styles.textButton}
              title={`Move the pin of ${noun} to the moment on screen`}
              data-testid="pin-here"
              onClick={() => pinItems(ids)}
            >
              Pin here
            </button>
          ) : null}
          <span className={styles.rule} aria-hidden="true" />
          <div className={styles.segments} role="radiogroup" aria-label="Visible for">
            {PIN_WINDOW_CHOICES.map((choice) => (
              <button
                key={choice.id}
                type="button"
                role="radio"
                aria-checked={isChosen(choice.windowMs)}
                className={styles.segment}
                title={`Visible ${choice.label} either side of the moment`}
                onClick={() => setPinWindow(ids, choice.windowMs)}
              >
                {choice.label}
              </button>
            ))}
            <button
              type="button"
              role="radio"
              aria-checked={isChosen(WHOLE_ROUND)}
              className={styles.segment}
              title="Visible through the whole round"
              onClick={() => setPinWindow(ids, WHOLE_ROUND)}
            >
              Whole round
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}
