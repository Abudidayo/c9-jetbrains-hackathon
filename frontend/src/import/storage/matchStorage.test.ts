import { describe, expect, it } from "vitest";
import { summarizeMatch } from "../library";
import { makeMatch } from "../testSupport";
import {
  MatchStorageError,
  QUOTA_MESSAGE,
  UNAVAILABLE_MESSAGE,
  createMemoryMatchStorage,
  createSafeMatchStorage,
  sortByImportedAt,
  type MatchStorage,
} from "./matchStorage";
import { createIndexedDbMatchStorage } from "./indexedDbMatchStorage";

const entry = (id: string, importedAt = "2026-11-27T10:00:00.000Z") => {
  const match = makeMatch({ id });
  return {
    match,
    summary: summarizeMatch(match, {
      sizeBytes: 1234,
      fileName: `${id}.json`,
      importedAt: new Date(importedAt),
    }),
  };
};

/** A storage whose every access rejects, like a browser that blocks site data. */
function failingStorage(code: "quota" | "unavailable" = "unavailable"): MatchStorage {
  const fail = () => Promise.reject(new MatchStorageError(code));
  return { list: fail, get: fail, put: fail, delete: fail, getLastOpenId: fail, setLastOpenId: fail };
}

describe("memory match storage", () => {
  it("stores, lists, gets and deletes matches and remembers the last open one", async () => {
    const storage = createMemoryMatchStorage();
    const a = entry("a");
    await storage.put(a.summary, a.match);
    await storage.setLastOpenId("a");
    expect((await storage.list()).map((s) => s.id)).toEqual(["a"]);
    expect(await storage.get("a")).toEqual(a.match);
    expect(await storage.get("missing")).toBeNull();
    expect(await storage.getLastOpenId()).toBe("a");
    await storage.delete("a");
    expect(await storage.list()).toEqual([]);
    expect(await storage.getLastOpenId()).toBeNull();
  });

  it("replaces a match stored under the same id", async () => {
    const storage = createMemoryMatchStorage();
    const first = entry("a");
    await storage.put(first.summary, first.match);
    const second = entry("a", "2026-11-28T10:00:00.000Z");
    await storage.put(second.summary, second.match);
    const list = await storage.list();
    expect(list).toHaveLength(1);
    expect(list[0]?.importedAt).toBe("2026-11-28T10:00:00.000Z");
  });
});

describe("summarizeMatch and ordering", () => {
  it("keeps what the library shows and nothing of the positions", () => {
    const { summary } = entry("m1");
    expect(summary).toEqual({
      id: "m1",
      mapName: "Ascent",
      mapId: "7eaecc1b-4337-bbf6-6ab9-04b8f06b3319",
      teamNames: ["Team Alpha", "Team Beta"],
      rounds: 3,
      sourceKind: "synthetic",
      synthetic: false,
      importedAt: "2026-11-27T10:00:00.000Z",
      sizeBytes: 1234,
      fileName: "m1.json",
      schemaVersion: "0.1.0",
    });
  });

  it("sorts the most recently imported first, and ties by id", () => {
    const sorted = sortByImportedAt([
      entry("b", "2026-11-27T10:00:00.000Z").summary,
      entry("a", "2026-11-27T10:00:00.000Z").summary,
      entry("c", "2026-11-28T10:00:00.000Z").summary,
    ]);
    expect(sorted.map((s) => s.id)).toEqual(["c", "a", "b"]);
  });
});

describe("safe match storage", () => {
  it("passes everything through when the browser storage works", async () => {
    const safe = createSafeMatchStorage(createMemoryMatchStorage());
    const a = entry("a");
    expect(await safe.put(a.summary, a.match)).toEqual({ persisted: true });
    expect((await safe.list())[0]?.volatile).toBeUndefined();
    expect(await safe.get("a")).toEqual(a.match);
    expect(safe.problem).toBeNull();
  });

  it("never rejects when the browser blocks storage: matches live in memory and say so", async () => {
    const safe = createSafeMatchStorage(failingStorage("unavailable"));
    const a = entry("a");
    const outcome = await safe.put(a.summary, a.match);
    expect(outcome).toEqual({
      persisted: false,
      problem: { code: "unavailable", message: UNAVAILABLE_MESSAGE },
    });
    expect(safe.problem?.code).toBe("unavailable");
    const list = await safe.list();
    expect(list).toHaveLength(1);
    expect(list[0]?.volatile).toBe(true);
    expect(await safe.get("a")).toEqual(a.match);
    await safe.setLastOpenId("a");
    expect(await safe.getLastOpenId()).toBe("a");
    expect(await safe.get("zzz")).toBeNull();
    expect(await safe.delete("a")).toBe(false); // the browser could not remove its copy (there was none to remove)
    expect(await safe.list()).toEqual([]); // the memory copy is gone either way
    expect(await safe.getLastOpenId()).toBeNull();
  });

  it("reports a full quota with its own message and clears it after a write that works", async () => {
    const working = createMemoryMatchStorage();
    let full = true;
    const flaky: MatchStorage = {
      ...working,
      put: (summary, match) =>
        full ? Promise.reject(new MatchStorageError("quota")) : working.put(summary, match),
    };
    const safe = createSafeMatchStorage(flaky);
    const a = entry("a");
    const first = await safe.put(a.summary, a.match);
    expect(first).toEqual({ persisted: false, problem: { code: "quota", message: QUOTA_MESSAGE } });
    full = false;
    expect(await safe.put(a.summary, a.match)).toEqual({ persisted: true });
    expect(safe.problem).toBeNull();
    const list = await safe.list();
    expect(list).toHaveLength(1);
    expect(list[0]?.volatile).toBeUndefined(); // the memory copy was dropped once the browser took it
  });

  it("treats an error that is not a MatchStorageError as unavailable", async () => {
    const odd: MatchStorage = {
      ...createMemoryMatchStorage(),
      list: () => Promise.reject(new Error("boom")),
    };
    const safe = createSafeMatchStorage(odd);
    expect(await safe.list()).toEqual([]);
    expect(safe.problem?.code).toBe("unavailable");
  });
});

describe("IndexedDB match storage, failure handling", () => {
  it("rejects with `unavailable` when there is no IndexedDB", async () => {
    const storage = createIndexedDbMatchStorage(() => undefined);
    await expect(storage.list()).rejects.toMatchObject({ name: "MatchStorageError", code: "unavailable" });
  });

  it("rejects with `unavailable` when reading the factory or opening the database throws", async () => {
    const blocked = createIndexedDbMatchStorage(() => {
      throw new DOMException("denied", "SecurityError");
    });
    await expect(blocked.getLastOpenId()).rejects.toMatchObject({ code: "unavailable" });
    const throwing = createIndexedDbMatchStorage(
      () =>
        ({
          open: () => {
            throw new DOMException("denied", "SecurityError");
          },
        }) as unknown as IDBFactory,
    );
    await expect(throwing.list()).rejects.toMatchObject({ code: "unavailable" });
  });

  it("rejects when opening reports an error, and tries again on the next access", async () => {
    let calls = 0;
    const factory = {
      open: () => {
        calls += 1;
        const request = {
          error: new DOMException("nope", "UnknownError"),
          onerror: null as (() => void) | null,
        };
        queueMicrotask(() => request.onerror?.());
        return request;
      },
    } as unknown as IDBFactory;
    const storage = createIndexedDbMatchStorage(() => factory);
    await expect(storage.list()).rejects.toMatchObject({ code: "unavailable" });
    await expect(storage.list()).rejects.toMatchObject({ code: "unavailable" });
    expect(calls).toBe(2);
  });

  it("the safe layer turns all of that into memory-only matches", async () => {
    const safe = createSafeMatchStorage(createIndexedDbMatchStorage(() => undefined));
    const a = entry("a");
    expect((await safe.put(a.summary, a.match)).persisted).toBe(false);
    expect((await safe.list()).map((s) => s.id)).toEqual(["a"]);
  });
});
