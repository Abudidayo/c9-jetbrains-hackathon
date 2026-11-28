import type { MatchTimeline } from "@/contract/match-timeline";
import { MatchStorageError, type MatchStorage, type StoredMatchSummary } from "./matchStorage";

export const DB_NAME = "motif-scout-matches";
const DB_VERSION = 1;
/** Small records for the library list, so listing never loads a match. */
const SUMMARIES = "summaries";
/** The matches themselves, by id. */
const MATCHES = "matches";
/** Key-value: the id of the last opened match. */
const META = "meta";
const LAST_OPEN_KEY = "last-open-match";

function isQuotaError(error: unknown): boolean {
  if (!(error instanceof DOMException)) return false;
  return (
    error.name === "QuotaExceededError" ||
    error.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    error.code === 22 ||
    error.code === 1014
  );
}

const toStorageError = (error: unknown) =>
  error instanceof MatchStorageError
    ? error
    : new MatchStorageError(isQuotaError(error) ? "quota" : "unavailable", error);

function openDatabase(factory: IDBFactory | undefined): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!factory) {
      reject(new MatchStorageError("unavailable"));
      return;
    }
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(DB_NAME, DB_VERSION);
    } catch (error) {
      reject(toStorageError(error));
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore(SUMMARIES, { keyPath: "id" });
      db.createObjectStore(MATCHES);
      db.createObjectStore(META);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(toStorageError(request.error));
    request.onblocked = () => reject(new MatchStorageError("unavailable"));
  });
}

/**
 * Matches in IndexedDB: one object store for summaries, one for the matches (structured-cloned as they are, no JSON
 * round trip) and one for small values. Writes resolve when the transaction has completed, so "stored" means stored.
 * `getFactory` is a function because merely reading `window.indexedDB` can throw when the browser blocks site data.
 */
export function createIndexedDbMatchStorage(
  getFactory: () => IDBFactory | undefined = () => globalThis.indexedDB,
): MatchStorage {
  let opening: Promise<IDBDatabase> | null = null;

  const database = (): Promise<IDBDatabase> => {
    opening ??= openDatabase(getFactory()).then(
      (db) => {
        // Another tab upgrading or the browser closing the connection: open a fresh one on the next access.
        db.onversionchange = () => {
          db.close();
          opening = null;
        };
        db.onclose = () => {
          opening = null;
        };
        return db;
      },
      (error: unknown) => {
        opening = null; // a later access may succeed (for example after storage is unblocked)
        throw error;
      },
    );
    return opening;
  };

  /** Runs `work` in one transaction and resolves with its result once the transaction has completed. */
  const transact = async <T>(
    stores: string[],
    mode: IDBTransactionMode,
    work: (tx: IDBTransaction) => IDBRequest<T> | null,
  ): Promise<T> => {
    try {
      const db = await database();
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(stores, mode);
        const request = work(tx);
        tx.oncomplete = () => resolve(request?.result as T);
        tx.onabort = () => reject(toStorageError(tx.error));
        tx.onerror = () => reject(toStorageError(tx.error));
      });
    } catch (error) {
      throw toStorageError(error);
    }
  };

  return {
    list: () =>
      transact<StoredMatchSummary[]>([SUMMARIES], "readonly", (tx) => tx.objectStore(SUMMARIES).getAll()),
    get: async (id) =>
      (await transact<MatchTimeline | undefined>([MATCHES], "readonly", (tx) =>
        tx.objectStore(MATCHES).get(id),
      )) ?? null,
    put: async (summary, match) => {
      await transact([SUMMARIES, MATCHES], "readwrite", (tx) => {
        tx.objectStore(MATCHES).put(match, summary.id);
        tx.objectStore(SUMMARIES).put(summary);
        return null;
      });
    },
    delete: async (id) => {
      await transact([SUMMARIES, MATCHES, META], "readwrite", (tx) => {
        tx.objectStore(SUMMARIES).delete(id);
        tx.objectStore(MATCHES).delete(id);
        const meta = tx.objectStore(META);
        const last = meta.get(LAST_OPEN_KEY);
        last.onsuccess = () => {
          if (last.result === id) meta.delete(LAST_OPEN_KEY);
        };
        return null;
      });
    },
    getLastOpenId: async () => {
      const value = await transact<unknown>([META], "readonly", (tx) =>
        tx.objectStore(META).get(LAST_OPEN_KEY),
      );
      return typeof value === "string" ? value : null;
    },
    setLastOpenId: async (id) => {
      await transact([META], "readwrite", (tx) => {
        const meta = tx.objectStore(META);
        if (id === null) meta.delete(LAST_OPEN_KEY);
        else meta.put(id, LAST_OPEN_KEY);
        return null;
      });
    },
  };
}
