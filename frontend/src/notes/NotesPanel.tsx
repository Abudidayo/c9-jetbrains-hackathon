import { useMemo, useRef, useState } from "react";
import { SIDE_STYLES } from "@/board/tokens/sideStyle";
import { getRoundEndMs } from "@/playback/engine/roundIndex";
import { useAppStore } from "@/store";
import type { BoardItem } from "@/store/boardEditSlice";
import { CopyMomentButton } from "./CopyMomentButton";
import { describeItem } from "./describe";
import { EditIcon, JumpIcon, PinFilledIcon, TrashIcon } from "./icons";
import { useNotesStore } from "./notesStore";
import { describeMoment, describeWindow, sortPinned } from "./pin";
import { roundIndexOfNumber } from "./pinActions";
import { hasPinnedItems, resolvePins, type PinResolution } from "./visibility";
import styles from "./NotesPanel.module.css";

/** Explains why pinned items cannot be placed: which match the board expects and what is loaded instead. */
function MatchBanner({ resolution }: { resolution: Exclude<PinResolution, { status: "resolved" }> }) {
  const expected = resolution.status === "unbound" ? null : resolution.expected;
  const expectedText = expected ? `match ${expected.match_id} (${expected.source_kind})` : null;
  return (
    <div className={styles.banner} role="status" data-testid="match-banner">
      <strong className={styles.bannerTitle}>
        {resolution.status === "unbound" ? "Match not named" : "Match not loaded"}
      </strong>
      <p className={styles.bannerText}>
        {resolution.status === "no-match" && expectedText
          ? `The pinned items belong to ${expectedText}. Load it to see them on the map and jump to their moments.`
          : resolution.status === "other-match" && expectedText
            ? `The pinned items belong to ${expectedText}, but match ${resolution.loadedId} is loaded. Load the right one to see them on the map and jump to their moments.`
            : "This board has pinned items but does not say which match they belong to, so their moments cannot be found."}
      </p>
      <p className={styles.bannerText}>
        Until then they are listed here and not drawn on the map. Always-shown notes are not affected.
      </p>
    </div>
  );
}

interface RowProps {
  item: BoardItem;
  selected: boolean;
  /** Where the jump would go (null when it cannot: no match, another match, or no such round). */
  jumpTo: { roundIndex: number; tMs: number } | null;
  jumpDisabledReason: string;
  /** Length of the item's round, for "whole round" (null when unknown). */
  roundEndMs: number | null;
  editing: boolean;
  onSelect: () => void;
  onJump: () => void;
  onStartEdit: () => void;
  onCommitEdit: (text: string) => void;
  onDelete: () => void;
}

function itemSwatch(item: BoardItem): { background?: string; ring?: string } {
  if (item.kind === "token") return { ring: SIDE_STYLES[item.side].color };
  return { background: item.color };
}

function ItemRow(props: RowProps) {
  const { item, selected, jumpTo, jumpDisabledReason, roundEndMs, editing } = props;
  const swatch = itemSwatch(item);
  const label = describeItem(item);
  return (
    <li className={styles.row} data-selected={selected} data-testid="notes-row" data-item-id={item.id}>
      <span
        className={styles.swatch}
        style={swatch.ring ? { borderColor: swatch.ring } : { background: swatch.background }}
        aria-hidden="true"
      />
      <div className={styles.rowMain}>
        {editing && item.kind === "note" ? (
          <NoteField initial={item.text} onCommit={props.onCommitEdit} />
        ) : (
          <button
            type="button"
            className={styles.rowText}
            data-kind={item.kind}
            title={
              item.kind === "note"
                ? "Select this note on the board (double click to edit)"
                : "Select on the board"
            }
            aria-current={selected}
            onClick={item.pin && jumpTo ? props.onJump : props.onSelect}
            onDoubleClick={item.kind === "note" ? props.onStartEdit : undefined}
          >
            {label}
          </button>
        )}
        <span className={styles.rowMeta}>
          {item.pin ? (
            <>
              <PinFilledIcon />
              {describeMoment(item.pin)}
              <span className={styles.faint}>{describeWindow(item.pin, roundEndMs)}</span>
            </>
          ) : (
            "Always shown"
          )}
        </span>
      </div>
      <div className={styles.rowActions}>
        {item.pin ? (
          <button
            type="button"
            className={styles.iconButton}
            disabled={!jumpTo}
            aria-label={`Jump to ${describeMoment(item.pin)}`}
            title={jumpTo ? `Jump to ${describeMoment(item.pin)}` : jumpDisabledReason}
            data-testid="notes-jump"
            onClick={props.onJump}
          >
            <JumpIcon />
          </button>
        ) : null}
        {item.kind === "note" ? (
          <button
            type="button"
            className={styles.iconButton}
            aria-label="Edit note"
            title="Edit note"
            data-testid="notes-edit"
            onClick={props.onStartEdit}
          >
            <EditIcon />
          </button>
        ) : null}
        <button
          type="button"
          className={styles.iconButton}
          aria-label={`Delete ${label}`}
          title="Delete"
          data-testid="notes-delete"
          onClick={props.onDelete}
        >
          <TrashIcon />
        </button>
      </div>
    </li>
  );
}

/**
 * The text of a note, edited in place. The rules are the canvas editor's: Enter is a new line; Escape, Ctrl / Cmd +
 * Enter or leaving the field saves; a note left empty is deleted. The caller makes that one undo step.
 */
function NoteField({ initial, onCommit }: { initial: string; onCommit: (text: string) => void }) {
  const [text, setText] = useState(initial);
  const done = useRef(false);
  const commit = () => {
    // Escape saves and unmounts the field, which can also blur it: save once.
    if (done.current) return;
    done.current = true;
    onCommit(text);
  };
  return (
    <textarea
      className={styles.field}
      aria-label="Note text"
      autoFocus
      rows={Math.min(5, Math.max(2, text.split("\n").length))}
      value={text}
      data-testid="notes-field"
      onChange={(event) => setText(event.target.value)}
      onFocus={(event) => event.currentTarget.setSelectionRange(text.length, text.length)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Escape" || (event.key === "Enter" && (event.metaKey || event.ctrlKey))) {
          event.preventDefault();
          commit();
        }
      }}
    />
  );
}

/**
 * The Notes tab: the board's notes and everything else pinned to a moment, in two groups. A row jumps playback to its
 * moment (paused) and selects the item; notes can be edited and everything deleted from here.
 */
export function NotesPanel() {
  const items = useAppStore((state) => state.board?.items);
  const matchRef = useAppStore((state) => state.board?.match_ref ?? null);
  const match = useAppStore((state) => state.match);
  const roundIndex = useAppStore((state) => state.roundIndex);
  const selectedIds = useAppStore((state) => state.selectedItemIds);
  const copyReport = useNotesStore((state) => state.copyReport);
  const [editingId, setEditingId] = useState<string | null>(null);

  const resolution = resolvePins(matchRef, match);
  const { pinned, always } = useMemo(
    () => ({
      pinned: sortPinned(items ?? []),
      always: (items ?? []).filter((item) => item.kind === "note" && item.pin === null),
    }),
    [items],
  );
  const selected = new Set(selectedIds);

  const jumpTargetOf = (item: BoardItem) => {
    if (!item.pin || !match || resolution.status !== "resolved") return null;
    const index = roundIndexOfNumber(match, item.pin.round, roundIndex);
    return index === -1 ? null : { roundIndex: index, tMs: item.pin.t_ms };
  };
  const reasonOf = (item: BoardItem): string => {
    if (resolution.status !== "resolved")
      return "Match not loaded: load the match these items belong to first.";
    return item.pin ? `Round ${item.pin.round} is not in the loaded match.` : "";
  };

  const jump = (item: BoardItem) => {
    const to = jumpTargetOf(item);
    if (!to) return;
    const state = useAppStore.getState();
    state.seek(to.roundIndex, to.tMs, { play: false });
    state.setSelectedItems([item.id]);
  };
  const commitEdit = (item: BoardItem, raw: string) => {
    setEditingId(null);
    const text = raw.replace(/\s+$/, "");
    const state = useAppStore.getState();
    if (text.trim() === "") state.removeBoardItems([item.id]);
    else if (item.kind === "note" && text !== item.text)
      state.updateBoardItem(item.id, (current) => (current.kind === "note" ? { ...current, text } : current));
  };

  const renderRow = (item: BoardItem) => (
    <ItemRow
      key={item.id}
      item={item}
      selected={selected.has(item.id)}
      jumpTo={jumpTargetOf(item)}
      jumpDisabledReason={reasonOf(item)}
      roundEndMs={
        item.pin && match
          ? getRoundEndMs(match, roundIndexOfNumber(match, item.pin.round, roundIndex)) || null
          : null
      }
      editing={editingId === item.id}
      onSelect={() => {
        if (resolution.status === "resolved" || item.pin === null)
          useAppStore.getState().setSelectedItems([item.id]);
      }}
      onJump={() => jump(item)}
      onStartEdit={() => setEditingId(item.id)}
      onCommitEdit={(text) => commitEdit(item, text)}
      onDelete={() => useAppStore.getState().removeBoardItems([item.id])}
    />
  );

  const total = pinned.length + always.length;
  return (
    <div className={styles.panel} data-testid="notes-panel">
      <div className={styles.header}>
        <h2 className={styles.title}>Notes</h2>
        <CopyMomentButton opens="down" />
      </div>
      <p className={styles.count} data-testid="notes-count">
        {total === 0 ? "Nothing yet" : `${pinned.length} pinned, ${always.length} always shown`}
      </p>
      {copyReport ? (
        <p className={styles.report} role="status" data-testid="copy-report">
          {copyReport.text}
        </p>
      ) : null}
      {resolution.status !== "resolved" && hasPinnedItems(items) ? (
        <MatchBanner resolution={resolution} />
      ) : null}

      {total === 0 ? (
        <div className={styles.empty} data-testid="notes-empty">
          <p className={styles.emptyTitle}>No notes yet</p>
          <p className={styles.emptyText}>
            Write a note with the Note tool, or pick any drawing or token, then choose Pin to this moment to
            show it only around the moment on screen. Switch on Pin new items to pin everything you add.
          </p>
        </div>
      ) : (
        <div className={styles.groups}>
          <section aria-labelledby="notes-pinned-heading">
            <h3 id="notes-pinned-heading" className={styles.groupTitle}>
              Pinned to moments <span className={styles.groupCount}>{pinned.length}</span>
            </h3>
            {pinned.length > 0 ? (
              <ul className={styles.list} data-testid="notes-pinned">
                {pinned.map(renderRow)}
              </ul>
            ) : (
              <p className={styles.groupEmpty}>Nothing is pinned to a moment.</p>
            )}
          </section>
          <section aria-labelledby="notes-always-heading">
            <h3 id="notes-always-heading" className={styles.groupTitle}>
              Always shown <span className={styles.groupCount}>{always.length}</span>
            </h3>
            {always.length > 0 ? (
              <ul className={styles.list} data-testid="notes-always">
                {always.map(renderRow)}
              </ul>
            ) : (
              <p className={styles.groupEmpty}>No note is shown at all times.</p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
