import type { BoardDoc } from "@/contract/board-doc";
import { loadBoardDoc } from "./migrations";

/**
 * Where boards are kept between visits.
 *
 * Choice: `localStorage`. A board is a small JSON document (a few KB, tens of KB with long freehand strokes) and a
 * person keeps dozens at most, so the ~5 MB quota is plenty; in exchange the API is synchronous, which keeps restore
 * on start deterministic and makes the flush on `pagehide` reliable (an async write may not finish while the page is
 * being torn down). If boards ever outgrow it, an IndexedDB implementation can replace `createLocalBoardStorage`
 * behind this interface (it would make the interface async).
 *
 * Every raw implementation throws `BoardStorageError`; `createSafeBoardStorage` is the layer the app talks to, and it
 * never throws.
 */

export type StorageProblemCode = "quota" | "unavailable";

export interface StorageProblem {
  code: StorageProblemCode;
  /** One calm sentence for a tooltip or notice. */
  message: string;
}

export const QUOTA_MESSAGE =
  "This browser's storage is full. Delete boards you no longer need, or export this board to a file.";
export const UNAVAILABLE_MESSAGE =
  "This browser is blocking storage (private mode or disabled site data). The board stays in memory only: export it to a file to keep it.";

export class BoardStorageError extends Error {
  readonly code: StorageProblemCode;
  constructor(code: StorageProblemCode, cause?: unknown) {
    super(code === "quota" ? QUOTA_MESSAGE : UNAVAILABLE_MESSAGE, { cause });
    this.name = "BoardStorageError";
    this.code = code;
  }
}

/** What the open list needs about a board, without the items. */
export interface BoardSummary {
  id: string;
  name: string;
  mapName: string;
  itemCount: number;
  createdAt: string;
  updatedAt: string;
}

export function summarizeBoard(board: BoardDoc): BoardSummary {
  return {
    id: board.id,
    name: board.name,
    mapName: board.map.name,
    itemCount: board.items.length,
    createdAt: board.created_at,
    updatedAt: board.updated_at,
  };
}

/** Most recently edited first; ties fall back to name and id so the order never flickers. */
export function sortByLastEdited(boards: readonly BoardSummary[]): BoardSummary[] {
  return [...boards].sort((a, b) => {
    const byTime = Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
    if (byTime !== 0 && !Number.isNaN(byTime)) return byTime;
    return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
  });
}

export interface BoardStorage {
  /** Every stored board that is readable and valid; damaged entries are skipped. Unsorted. */
  list(): BoardSummary[];
  /** The board, or null when it is not stored or its stored form is damaged. */
  get(id: string): BoardDoc | null;
  put(board: BoardDoc): void;
  delete(id: string): void;
  /** The board the person had open last, so the next visit can reopen it. */
  getLastOpenId(): string | null;
  setLastOpenId(id: string | null): void;
}

// ---------------------------------------------------------------- memory

export function createMemoryBoardStorage(): BoardStorage {
  const boards = new Map<string, BoardDoc>();
  let lastOpen: string | null = null;
  return {
    list: () => [...boards.values()].map(summarizeBoard),
    get: (id) => {
      const board = boards.get(id);
      return board ? structuredClone(board) : null;
    },
    put: (board) => void boards.set(board.id, structuredClone(board)),
    delete: (id) => void boards.delete(id),
    getLastOpenId: () => lastOpen,
    setLastOpenId: (id) => void (lastOpen = id),
  };
}

// ---------------------------------------------------------------- localStorage

const BOARD_KEY_PREFIX = "motif-scout:board:";
const LAST_OPEN_KEY = "motif-scout:last-open-board";

function isQuotaError(error: unknown): boolean {
  if (!(error instanceof DOMException)) return false;
  // 22 and 1014 are the legacy codes (Chrome, Firefox); the names are the standard way.
  return (
    error.name === "QuotaExceededError" ||
    error.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    error.code === 22 ||
    error.code === 1014
  );
}

/** Runs one storage access; whatever it throws (blocked storage, quota, a missing API) becomes a BoardStorageError. */
function guarded<T>(access: () => T): T {
  try {
    return access();
  } catch (error) {
    throw new BoardStorageError(isQuotaError(error) ? "quota" : "unavailable", error);
  }
}

function parseStored(text: string | null): BoardDoc | null {
  if (text === null) return null;
  try {
    const result = loadBoardDoc(JSON.parse(text));
    return result.ok ? result.value : null;
  } catch {
    return null;
  }
}

/**
 * Boards in `localStorage`, one key per board. `getStorage` is a function because merely reading `window.localStorage`
 * throws when the browser blocks site data.
 */
export function createLocalBoardStorage(getStorage: () => Storage = () => window.localStorage): BoardStorage {
  const keyOf = (id: string) => `${BOARD_KEY_PREFIX}${id}`;
  return {
    list: () =>
      guarded(() => {
        const storage = getStorage();
        const summaries: BoardSummary[] = [];
        for (let index = 0; index < storage.length; index++) {
          const key = storage.key(index);
          if (!key?.startsWith(BOARD_KEY_PREFIX)) continue;
          const board = parseStored(storage.getItem(key));
          if (board) summaries.push(summarizeBoard(board));
        }
        return summaries;
      }),
    get: (id) => guarded(() => parseStored(getStorage().getItem(keyOf(id)))),
    put: (board) => guarded(() => getStorage().setItem(keyOf(board.id), JSON.stringify(board))),
    delete: (id) => guarded(() => getStorage().removeItem(keyOf(id))),
    getLastOpenId: () => guarded(() => getStorage().getItem(LAST_OPEN_KEY)),
    setLastOpenId: (id) =>
      guarded(() => {
        const storage = getStorage();
        if (id === null) storage.removeItem(LAST_OPEN_KEY);
        else storage.setItem(LAST_OPEN_KEY, id);
      }),
  };
}

// ---------------------------------------------------------------- the layer the app uses

export type PutOutcome = { persisted: true } | { persisted: false; problem: StorageProblem };

/**
 * A storage that never throws. Reads and writes go to the browser storage; when that fails, the board is kept in memory
 * for the rest of the visit and `problem` says why, so the UI can show "Not saved in this browser" and keep working.
 * A later successful write clears the problem.
 */
export interface SafeBoardStorage {
  list(): BoardSummary[];
  get(id: string): BoardDoc | null;
  put(board: BoardDoc): PutOutcome;
  delete(id: string): void;
  getLastOpenId(): string | null;
  setLastOpenId(id: string | null): void;
  /** Why the last storage access failed, or null when the last one worked. */
  readonly problem: StorageProblem | null;
}

const toProblem = (error: unknown): StorageProblem => {
  const code: StorageProblemCode = error instanceof BoardStorageError ? error.code : "unavailable";
  return { code, message: code === "quota" ? QUOTA_MESSAGE : UNAVAILABLE_MESSAGE };
};

export function createSafeBoardStorage(
  primary: BoardStorage,
  fallback: BoardStorage = createMemoryBoardStorage(),
): SafeBoardStorage {
  let problem: StorageProblem | null = null;
  let lastOpenInMemory: string | null = null;

  /** Run a primary access; on failure record why and return `onFailure`. */
  const attempt = <T>(access: () => T, onFailure: T): T => {
    try {
      return access();
    } catch (error) {
      problem = toProblem(error);
      return onFailure;
    }
  };

  return {
    // Memory entries are boards the browser refused to store; a successful write removes them, so they are the newest.
    list: () => {
      const byId = new Map<string, BoardSummary>();
      for (const summary of attempt(() => primary.list(), [])) byId.set(summary.id, summary);
      for (const summary of fallback.list()) byId.set(summary.id, summary);
      return [...byId.values()];
    },
    get: (id) => fallback.get(id) ?? attempt(() => primary.get(id), null),
    put: (board) => {
      try {
        primary.put(board);
        fallback.delete(board.id);
        problem = null;
        return { persisted: true };
      } catch (error) {
        fallback.put(board);
        problem = toProblem(error);
        return { persisted: false, problem };
      }
    },
    delete: (id) => {
      fallback.delete(id);
      attempt(() => primary.delete(id), undefined);
    },
    getLastOpenId: () => attempt(() => primary.getLastOpenId(), lastOpenInMemory) ?? lastOpenInMemory,
    setLastOpenId: (id) => {
      lastOpenInMemory = id;
      attempt(() => primary.setLastOpenId(id), undefined);
    },
    get problem() {
      return problem;
    },
  };
}
