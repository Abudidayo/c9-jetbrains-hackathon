import type { BoardDoc } from "@/contract/board-doc";
import { useAppStore } from "@/store";
import { createEmptyBoard } from "@/store/boardSlice";
import { createAutosaver, type Autosaver } from "./autosave";
import { checkBoardFile, downloadBoardFile, parseBoardText } from "./boardFile";
import {
  createLocalBoardStorage,
  createSafeBoardStorage,
  sortByLastEdited,
  type BoardSummary,
  type SafeBoardStorage,
} from "./boardStorage";
import { usePersistenceStore } from "./persistenceStore";

/** The name every new board starts with. A board that still has it and no items has not been touched. */
export const DEFAULT_BOARD_NAME = "Untitled board";
/** BoardDoc.name allows 200 characters. */
export const MAX_BOARD_NAME_LENGTH = 200;

const isPristine = (board: BoardDoc) => board.items.length === 0 && board.name === DEFAULT_BOARD_NAME;

function newBoardId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `board-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export type ImportResult =
  | { ok: true; board: BoardDoc; gotNewId: boolean; persisted: boolean }
  | { ok: false; title: string; details: string[] };

export interface BoardPersistence {
  /** Reopen the board the person had open last, then keep saving the current board. Returns the cleanup. */
  start: () => () => void;
  /** Write a pending change now. */
  flush: () => void;
  /** Saved boards, most recently edited first. */
  listBoards: () => BoardSummary[];
  newBoard: () => void;
  openBoard: (id: string) => boolean;
  duplicateBoard: () => void;
  /** Deleting the open board leaves a new empty board in its place. */
  deleteBoard: (id: string) => boolean;
  /** False when the name is empty after trimming; names are cut to 200 characters. */
  renameBoard: (name: string) => boolean;
  importBoardText: (text: string) => ImportResult;
  importBoardFile: (file: File) => Promise<ImportResult>;
  exportBoardFile: () => string | null;
}

interface Options {
  storage: SafeBoardStorage;
  delayMs?: number;
}

/**
 * Everything that moves boards between the app (`useAppStore`) and the browser's storage: restore on start, autosave,
 * and the operations behind the boards menu. Written against `SafeBoardStorage`, so no operation here can throw
 * because of the browser: a storage failure becomes the "Not saved in this browser" status and the board stays usable
 * in memory.
 */
export function createBoardPersistence({ storage, delayMs }: Options): BoardPersistence {
  const ui = () => usePersistenceStore.getState();
  const app = () => useAppStore.getState();
  const currentBoard = () => app().board;

  /** Status for a board that is open and not waiting for a write. */
  const syncStatus = (board: BoardDoc | null) => {
    if (storage.problem) ui().setNotSaved(storage.problem);
    else ui().setSaveStatus(board && storage.get(board.id) !== null ? "saved" : "idle");
  };

  const saveBoard = (board: BoardDoc) => {
    const outcome = storage.put(board);
    if (outcome.persisted) {
      storage.setLastOpenId(board.id);
      ui().setSaveStatus("saved");
    } else {
      ui().setNotSaved(outcome.problem);
    }
  };

  const autosaver: Autosaver<BoardDoc> = createAutosaver<BoardDoc>({
    read: currentBoard,
    subscribe: (onChange) =>
      useAppStore.subscribe((state, previous) => state.board !== previous.board && onChange()),
    // An untouched empty board is not worth a slot in the list, unless it was saved before and just got emptied.
    shouldSave: (board) => !isPristine(board) || storage.get(board.id) !== null,
    save: saveBoard,
    onPending: () => ui().setSaveStatus("saving"),
    onSkipped: (board) => syncStatus(board),
    delayMs,
  });

  /** Make `board` the open board. It is already in storage (or deliberately not stored): nothing is queued to write. */
  const load = (board: BoardDoc) => {
    app().replaceBoard(board);
    autosaver.markSaved(board);
    storage.setLastOpenId(board.id);
    syncStatus(board);
  };

  const fail = (message: string) => ui().showNotice("error", message);

  const persistence: BoardPersistence = {
    start: () => {
      const lastId = storage.getLastOpenId();
      const current = currentBoard();
      // Only replace the board nobody has touched yet; a second start (React StrictMode) finds it already restored.
      if (lastId && current && current.id !== lastId && isPristine(current)) {
        const stored = storage.get(lastId);
        if (stored) app().replaceBoard(stored);
      }
      autosaver.markSaved(currentBoard()!);
      syncStatus(currentBoard());
      autosaver.start();
      return () => {
        autosaver.flush();
        autosaver.stop();
      };
    },

    flush: () => autosaver.flush(),

    listBoards: () => {
      autosaver.flush();
      return sortByLastEdited(storage.list());
    },

    newBoard: () => {
      autosaver.flush();
      const current = currentBoard();
      const map = current ? { id: current.map.id ?? "", name: current.map.name } : undefined;
      load(createEmptyBoard(map ?? { id: "", name: "Unknown map" }, current?.orientation));
    },

    openBoard: (id) => {
      autosaver.flush();
      if (currentBoard()?.id === id) return true;
      const board = storage.get(id);
      if (!board) {
        fail("That board could not be opened. It may have been deleted or its saved copy is damaged.");
        return false;
      }
      load(board);
      return true;
    },

    duplicateBoard: () => {
      autosaver.flush();
      const source = currentBoard();
      if (!source) return;
      const now = new Date().toISOString();
      const suffix = " copy";
      const copy: BoardDoc = {
        ...structuredClone(source),
        id: newBoardId(),
        name: `${source.name.slice(0, MAX_BOARD_NAME_LENGTH - suffix.length)}${suffix}`,
        created_at: now,
        updated_at: now,
      };
      const outcome = storage.put(copy);
      load(copy);
      if (!outcome.persisted) ui().setNotSaved(outcome.problem);
    },

    deleteBoard: (id) => {
      const current = currentBoard();
      const isCurrent = current?.id === id;
      if (isCurrent && current)
        autosaver.markSaved(current); // a waiting write must not bring it back
      else autosaver.flush();
      const name = isCurrent ? current.name : (storage.get(id)?.name ?? "The board");
      storage.delete(id);
      if (storage.get(id) !== null) {
        fail(`"${name}" could not be deleted because the browser would not let go of it.`);
        return false;
      }
      if (isCurrent) persistence.newBoard();
      ui().showNotice("info", `Deleted "${name}".`);
      return true;
    },

    renameBoard: (name) => {
      const trimmed = name.trim().slice(0, MAX_BOARD_NAME_LENGTH);
      if (trimmed === "") return false;
      const board = currentBoard();
      if (!board || board.name === trimmed) return true;
      // The name is not an item, so it does not belong in the undo history; the board slice has no action for it.
      useAppStore.setState({ board: { ...board, name: trimmed, updated_at: new Date().toISOString() } });
      return true;
    },

    importBoardText: (text) => {
      const parsed = parseBoardText(text);
      if (!parsed.ok) return parsed;
      autosaver.flush();
      let board = parsed.board;
      // Never overwrite: an id that is already here (saved, or the open board) gets a new one.
      const taken = currentBoard()?.id === board.id || storage.get(board.id) !== null;
      if (taken) board = { ...board, id: newBoardId() };
      const outcome = storage.put(board);
      load(board);
      if (!outcome.persisted) ui().setNotSaved(outcome.problem);
      return { ok: true, board, gotNewId: taken, persisted: outcome.persisted };
    },

    importBoardFile: async (file) => {
      const problem = checkBoardFile(file);
      if (problem) return { ok: false, title: problem, details: [] };
      let text: string;
      try {
        text = await file.text();
      } catch {
        return { ok: false, title: `"${file.name}" could not be read.`, details: [] };
      }
      return persistence.importBoardText(text);
    },

    exportBoardFile: () => {
      const board = currentBoard();
      if (!board) return null;
      try {
        return downloadBoardFile(board);
      } catch {
        fail("The board file could not be created.");
        return null;
      }
    },
  };
  return persistence;
}

let shared: BoardPersistence | null = null;

/** The app's one persistence instance, on the browser's `localStorage`. */
export function getBoardPersistence(): BoardPersistence {
  shared ??= createBoardPersistence({ storage: createSafeBoardStorage(createLocalBoardStorage()) });
  return shared;
}

/** For tests: swap the shared instance (or pass null to rebuild the default one on next use). */
export function setBoardPersistence(instance: BoardPersistence | null): void {
  shared = instance;
}
