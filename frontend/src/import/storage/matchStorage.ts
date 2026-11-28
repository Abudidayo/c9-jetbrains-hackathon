import type { MatchTimeline } from "@/contract/match-timeline";

/**
 * Where imported matches are kept between visits: this browser, and nowhere else. A match is megabytes of positions,
 * so it goes in IndexedDB (localStorage holds about 5 MB). The interface is async because IndexedDB is.
 *
 * Data rule (`docs/DATA_LICENSING.md`, `docs/API_CONTRACT.md`): a stored match is the person's own data on their own
 * machine. Nothing here writes a match anywhere else (not `public/`, not the build, not the network), and there is no
 * export on purpose.
 *
 * Every raw implementation throws `MatchStorageError`; `createSafeMatchStorage` is the layer the app talks to, and it
 * never throws.
 */

export type StorageProblemCode = "quota" | "unavailable";

export interface StorageProblem {
  code: StorageProblemCode;
  /** One calm sentence for the library. */
  message: string;
}

export const QUOTA_MESSAGE =
  "This browser's storage is full, so the match could not be kept. It stays open until you close the page. Remove matches you no longer need to make room.";
export const UNAVAILABLE_MESSAGE =
  "This browser is blocking storage (private mode or disabled site data). Matches stay open for this visit only.";

export class MatchStorageError extends Error {
  readonly code: StorageProblemCode;
  constructor(code: StorageProblemCode, cause?: unknown) {
    super(code === "quota" ? QUOTA_MESSAGE : UNAVAILABLE_MESSAGE, { cause });
    this.name = "MatchStorageError";
    this.code = code;
  }
}

/** What the library list needs about a stored match, without its positions. */
export interface StoredMatchSummary {
  /** `match.match.id`: importing the same match again replaces the stored copy. */
  id: string;
  mapName: string;
  mapId: string | null;
  teamNames: [string, string];
  rounds: number;
  sourceKind: MatchTimeline["source"]["kind"];
  synthetic: boolean;
  /** ISO time of the import. */
  importedAt: string;
  /** Approximate: the size of the file it came from, or of its JSON. */
  sizeBytes: number;
  /** The name of the file it was imported from, when there was one. */
  fileName: string | null;
  schemaVersion: string;
  /** Set by the safe layer: the browser would not keep it, so it lives in memory until the page closes. */
  volatile?: boolean;
}

export interface MatchStorage {
  /** Every stored summary, unsorted. */
  list(): Promise<StoredMatchSummary[]>;
  /** The match, or null when it is not stored. */
  get(id: string): Promise<MatchTimeline | null>;
  put(summary: StoredMatchSummary, match: MatchTimeline): Promise<void>;
  delete(id: string): Promise<void>;
  /** The match the person had open last, so the next visit can reopen it. */
  getLastOpenId(): Promise<string | null>;
  setLastOpenId(id: string | null): Promise<void>;
}

/** Most recently imported first; ties fall back to the id so the order never flickers. */
export function sortByImportedAt(summaries: readonly StoredMatchSummary[]): StoredMatchSummary[] {
  return [...summaries].sort((a, b) => {
    const byTime = Date.parse(b.importedAt) - Date.parse(a.importedAt);
    if (byTime !== 0 && !Number.isNaN(byTime)) return byTime;
    return a.id.localeCompare(b.id);
  });
}

// ---------------------------------------------------------------- memory

export function createMemoryMatchStorage(): MatchStorage {
  const matches = new Map<string, { summary: StoredMatchSummary; match: MatchTimeline }>();
  let lastOpen: string | null = null;
  return {
    list: () => Promise.resolve([...matches.values()].map((entry) => ({ ...entry.summary }))),
    // The caller owns what it passes in and gets what it was given back: matches are treated as immutable
    // everywhere in the app, so there is no need to copy megabytes.
    get: (id) => Promise.resolve(matches.get(id)?.match ?? null),
    put: (summary, match) => {
      matches.set(summary.id, { summary: { ...summary }, match });
      return Promise.resolve();
    },
    delete: (id) => {
      matches.delete(id);
      if (lastOpen === id) lastOpen = null;
      return Promise.resolve();
    },
    getLastOpenId: () => Promise.resolve(lastOpen),
    setLastOpenId: (id) => {
      lastOpen = id;
      return Promise.resolve();
    },
  };
}

// ---------------------------------------------------------------- the layer the app uses

export type PutOutcome = { persisted: true } | { persisted: false; problem: StorageProblem };

/**
 * A storage that never rejects. Reads and writes go to the browser; when that fails, the match is kept in memory for
 * the rest of the visit (listed as `volatile`) and `problem` says why, so the library can say so calmly and the app
 * keeps working. A later successful write clears the problem.
 */
export interface SafeMatchStorage {
  list(): Promise<StoredMatchSummary[]>;
  get(id: string): Promise<MatchTimeline | null>;
  put(summary: StoredMatchSummary, match: MatchTimeline): Promise<PutOutcome>;
  /** False when the browser would not let go of it. */
  delete(id: string): Promise<boolean>;
  getLastOpenId(): Promise<string | null>;
  setLastOpenId(id: string | null): Promise<void>;
  /** Why the last storage access failed, or null when nothing has failed since the last successful write. */
  readonly problem: StorageProblem | null;
}

const toProblem = (error: unknown): StorageProblem => {
  const code: StorageProblemCode = error instanceof MatchStorageError ? error.code : "unavailable";
  return { code, message: code === "quota" ? QUOTA_MESSAGE : UNAVAILABLE_MESSAGE };
};

export function createSafeMatchStorage(
  primary: MatchStorage,
  fallback: MatchStorage = createMemoryMatchStorage(),
): SafeMatchStorage {
  let problem: StorageProblem | null = null;
  let lastOpenInMemory: string | null = null;

  /** Runs a primary access; on failure records why and returns `onFailure`. Never rejects. */
  const attempt = async <T>(access: () => Promise<T>, onFailure: T): Promise<T> => {
    try {
      return await access();
    } catch (error) {
      problem = toProblem(error);
      return onFailure;
    }
  };

  return {
    // Memory entries are matches the browser refused to store; a successful write removes them, so they are the newest.
    list: async () => {
      const byId = new Map<string, StoredMatchSummary>();
      for (const summary of await attempt(() => primary.list(), [])) byId.set(summary.id, summary);
      for (const summary of await fallback.list()) byId.set(summary.id, { ...summary, volatile: true });
      return [...byId.values()];
    },
    get: async (id) => (await fallback.get(id)) ?? (await attempt(() => primary.get(id), null)),
    put: async (summary, match) => {
      try {
        await primary.put(summary, match);
        await fallback.delete(summary.id);
        problem = null;
        return { persisted: true };
      } catch (error) {
        await fallback.put(summary, match);
        problem = toProblem(error);
        return { persisted: false, problem };
      }
    },
    delete: async (id) => {
      await fallback.delete(id);
      const removed = await attempt(async () => (await primary.delete(id), true), false);
      if (lastOpenInMemory === id) lastOpenInMemory = null;
      return removed;
    },
    getLastOpenId: async () =>
      (await attempt(() => primary.getLastOpenId(), lastOpenInMemory)) ?? lastOpenInMemory,
    setLastOpenId: async (id) => {
      lastOpenInMemory = id;
      await attempt(() => primary.setLastOpenId(id), undefined);
    },
    get problem() {
      return problem;
    },
  };
}
