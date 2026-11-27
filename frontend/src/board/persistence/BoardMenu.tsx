import { useEffect, useId, useRef, useState } from "react";
import { useAppStore } from "@/store";
import { BoardNameField } from "./BoardNameField";
import { ConfirmDeleteDialog } from "./ConfirmDeleteDialog";
import { ImportDialog, type ImportFailure } from "./ImportDialog";
import { NoticeToast } from "./NoticeToast";
import { OpenBoardDialog } from "./OpenBoardDialog";
import { SaveStatus } from "./SaveStatus";
import type { BoardSummary } from "./boardStorage";
import { canCopyImage, copyBoardImage, downloadBoardImage } from "./exportImage";
import { getBoardPersistence } from "./persistence";
import { usePersistenceStore } from "./persistenceStore";
import styles from "./BoardMenu.module.css";

type Dialog =
  | { kind: "open"; boards: BoardSummary[] }
  | { kind: "import" }
  | { kind: "delete"; id: string; name: string; itemCount: number; backToList: boolean };

interface Entry {
  id: string;
  label: string;
  run: () => void;
  separatorBefore?: boolean;
  disabled?: boolean;
}

/**
 * The board's name, its save status and the boards menu (new, open, duplicate, delete, import and export), for the top
 * bar. All work is done by `persistence.ts`; this file is only the menu, the dialogs and the messages.
 */
export function BoardMenu() {
  const menuId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState(false);
  const currentId = useAppStore((state) => state.board?.id ?? null);
  const hasBoard = useAppStore((state) => state.board !== null);
  const notify = usePersistenceStore.getState().showNotice;

  const closeMenu = () => setMenuOpen(false);

  const listBoards = () => getBoardPersistence().listBoards();

  const confirmDelete = (board: Pick<BoardSummary, "id" | "name" | "itemCount">, backToList: boolean) =>
    setDialog({ kind: "delete", id: board.id, name: board.name, itemCount: board.itemCount, backToList });

  const imageAction = async (action: "download" | "copy") => {
    setBusy(true);
    try {
      if (action === "download") {
        const result = await downloadBoardImage();
        if (result.ok) notify("info", `Saved ${result.fileName}.`);
        else notify("error", result.message);
      } else {
        const result = await copyBoardImage();
        if (result.ok) notify("info", "Image copied to the clipboard.");
        else notify("error", result.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const entries: Entry[] = [
    { id: "new", label: "New board", run: () => getBoardPersistence().newBoard() },
    { id: "open", label: "Open board...", run: () => setDialog({ kind: "open", boards: listBoards() }) },
    { id: "duplicate", label: "Duplicate", run: () => getBoardPersistence().duplicateBoard() },
    {
      id: "delete",
      label: "Delete board...",
      run: () => {
        const board = useAppStore.getState().board;
        if (board) confirmDelete({ id: board.id, name: board.name, itemCount: board.items.length }, false);
      },
    },
    {
      id: "import",
      label: "Import file...",
      separatorBefore: true,
      run: () => setDialog({ kind: "import" }),
    },
    {
      id: "export-file",
      label: "Export file",
      run: () => {
        const name = getBoardPersistence().exportBoardFile();
        if (name) notify("info", `Saved ${name}.`);
      },
    },
    { id: "export-image", label: "Export image", disabled: busy, run: () => void imageAction("download") },
    ...(canCopyImage()
      ? [{ id: "copy-image", label: "Copy image", disabled: busy, run: () => void imageAction("copy") }]
      : []),
  ];

  // Menu: focus the first item when it opens; close on outside press.
  useEffect(() => {
    if (!menuOpen) return;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !triggerRef.current?.contains(target)) setMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [menuOpen]);

  const onMenuKeyDown = (event: React.KeyboardEvent) => {
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? [],
    );
    const index = items.indexOf(document.activeElement as HTMLElement);
    const move = (to: number) => {
      event.preventDefault();
      items[(to + items.length) % items.length]?.focus();
    };
    switch (event.key) {
      case "ArrowDown":
        return move(index + 1);
      case "ArrowUp":
        return move(index <= 0 ? items.length - 1 : index - 1);
      case "Home":
        return move(0);
      case "End":
        return move(items.length - 1);
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        closeMenu();
        triggerRef.current?.focus();
        return;
      case "Tab":
        closeMenu();
        return;
    }
  };

  const closeDialog = () => setDialog(null);

  const importFile = async (file: File): Promise<ImportFailure | null> => {
    const result = await getBoardPersistence().importBoardFile(file);
    if (!result.ok) return { title: result.title, details: result.details };
    closeDialog();
    notify(
      result.persisted ? "info" : "error",
      `Imported "${result.board.name}"${result.gotNewId ? ". A board with the same id already exists here, so this one was added as a separate board" : ""}${result.persisted ? "." : ". It could not be saved in this browser: export it to keep it."}`,
    );
    return null;
  };

  return (
    <div className={styles.root}>
      <div className={styles.identity}>
        <BoardNameField />
        <SaveStatus />
      </div>
      <div className={styles.menuWrap}>
        <button
          ref={triggerRef}
          type="button"
          className={styles.trigger}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? menuId : undefined}
          disabled={!hasBoard}
          data-testid="board-menu-button"
          onClick={() => setMenuOpen((open) => !open)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" && !menuOpen) {
              event.preventDefault();
              setMenuOpen(true);
            }
          }}
        >
          <span className={styles.triggerLabel}>Board</span>
          <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
            <path
              d="m3 4.5 3 3 3-3"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
        {menuOpen ? (
          <div
            ref={menuRef}
            id={menuId}
            className={styles.menu}
            role="menu"
            aria-label="Board"
            onKeyDown={onMenuKeyDown}
          >
            {entries.map((entry) => (
              <div key={entry.id} role="none">
                {entry.separatorBefore ? <div className={styles.separator} role="separator" /> : null}
                <button
                  type="button"
                  role="menuitem"
                  className={styles.item}
                  disabled={entry.disabled}
                  onClick={() => {
                    closeMenu();
                    // The dialogs return focus to the trigger; so does a plain command.
                    triggerRef.current?.focus();
                    entry.run();
                  }}
                >
                  {entry.label}
                </button>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {dialog?.kind === "open" ? (
        <OpenBoardDialog
          boards={dialog.boards}
          currentId={currentId}
          onClose={closeDialog}
          onOpen={(id) => {
            if (getBoardPersistence().openBoard(id)) closeDialog();
          }}
          onDelete={(board) => confirmDelete(board, true)}
        />
      ) : null}
      {dialog?.kind === "import" ? <ImportDialog onImport={importFile} onClose={closeDialog} /> : null}
      {dialog?.kind === "delete" ? (
        <ConfirmDeleteDialog
          name={dialog.name}
          itemCount={dialog.itemCount}
          onChoose={(confirmed) => {
            if (confirmed) getBoardPersistence().deleteBoard(dialog.id);
            setDialog(dialog.backToList ? { kind: "open", boards: listBoards() } : null);
          }}
        />
      ) : null}
      <NoticeToast />
    </div>
  );
}
