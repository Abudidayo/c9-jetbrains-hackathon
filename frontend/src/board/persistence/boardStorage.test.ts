import { describe, expect, it } from "vitest";
import {
  BoardStorageError,
  QUOTA_MESSAGE,
  UNAVAILABLE_MESSAGE,
  createLocalBoardStorage,
  createMemoryBoardStorage,
  createSafeBoardStorage,
  sortByLastEdited,
  summarizeBoard,
  type BoardStorage,
} from "./boardStorage";
import { fakeStorage, makeBoard, sampleBoard } from "./testSupport";

const implementations: [string, () => BoardStorage][] = [
  ["memory", () => createMemoryBoardStorage()],
  [
    "localStorage",
    () => {
      const raw = fakeStorage();
      return createLocalBoardStorage(() => raw);
    },
  ],
];

describe.each(implementations)("BoardStorage (%s)", (_name, create) => {
  it("stores, lists, reads and deletes boards", () => {
    const storage = create();
    const a = makeBoard("a");
    const b = makeBoard("b", { name: "Second" });
    storage.put(a);
    storage.put(b);
    expect(
      storage
        .list()
        .map((s) => s.id)
        .sort(),
    ).toEqual(["a", "b"]);
    expect(storage.get("a")).toEqual(a);
    expect(storage.get("missing")).toBeNull();
    storage.delete("a");
    expect(storage.get("a")).toBeNull();
    expect(storage.list().map((s) => s.id)).toEqual(["b"]);
  });

  it("replaces a board stored under the same id", () => {
    const storage = create();
    storage.put(makeBoard("a", { name: "One" }));
    storage.put(makeBoard("a", { name: "Two" }));
    expect(storage.list()).toHaveLength(1);
    expect(storage.get("a")?.name).toBe("Two");
  });

  it("keeps the last open board id", () => {
    const storage = create();
    expect(storage.getLastOpenId()).toBeNull();
    storage.setLastOpenId("a");
    expect(storage.getLastOpenId()).toBe("a");
    storage.setLastOpenId(null);
    expect(storage.getLastOpenId()).toBeNull();
  });

  it("summarises a board without its items", () => {
    const summary = summarizeBoard(sampleBoard());
    expect(summary).toEqual({
      id: "board-sample-001",
      name: "Sample: A execute notes",
      mapName: "Ascent",
      itemCount: 5,
      createdAt: "2026-11-27T00:00:00Z",
      updatedAt: "2026-11-27T00:00:00Z",
    });
  });
});

describe("localStorage implementation", () => {
  it("skips entries that are not valid boards", () => {
    const raw = fakeStorage();
    const storage = createLocalBoardStorage(() => raw);
    storage.put(makeBoard("good"));
    raw.setItem("motif-scout:board:broken", "{not json");
    raw.setItem("motif-scout:board:wrong", JSON.stringify({ schema_version: "0.1.0", id: "wrong" }));
    raw.setItem("unrelated", "x");
    expect(storage.list().map((s) => s.id)).toEqual(["good"]);
    expect(storage.get("broken")).toBeNull();
    expect(storage.get("wrong")).toBeNull();
  });

  it("reports a full storage as a quota error", () => {
    const raw = fakeStorage({ quotaBytes: 100 });
    const storage = createLocalBoardStorage(() => raw);
    expect(() => storage.put(makeBoard("a"))).toThrow(BoardStorageError);
    try {
      storage.put(makeBoard("a"));
    } catch (error) {
      expect((error as BoardStorageError).code).toBe("quota");
    }
  });

  it("reports blocked storage as unavailable, including when merely reading window.localStorage throws", () => {
    const blocked = createLocalBoardStorage(() => {
      throw new DOMException("denied", "SecurityError");
    });
    for (const access of [() => blocked.list(), () => blocked.get("a"), () => blocked.put(makeBoard("a"))]) {
      try {
        access();
        expect.unreachable();
      } catch (error) {
        expect(error).toBeInstanceOf(BoardStorageError);
        expect((error as BoardStorageError).code).toBe("unavailable");
      }
    }
  });
});

describe("sortByLastEdited", () => {
  it("puts the most recently edited board first and breaks ties by name", () => {
    const boards = [
      summarizeBoard(makeBoard("old", { updated_at: "2026-11-01T00:00:00Z" })),
      summarizeBoard(makeBoard("new", { updated_at: "2026-11-26T00:00:00Z" })),
      summarizeBoard(makeBoard("b", { name: "B", updated_at: "2026-11-10T00:00:00Z" })),
      summarizeBoard(makeBoard("a", { name: "A", updated_at: "2026-11-10T00:00:00Z" })),
    ];
    expect(sortByLastEdited(boards).map((b) => b.id)).toEqual(["new", "a", "b", "old"]);
  });
});

describe("createSafeBoardStorage", () => {
  const full = fakeStorage({ quotaBytes: 50 });
  const blockedRaw = fakeStorage({ throwOn: "all" });
  const blocked = () => createLocalBoardStorage(() => blockedRaw);

  it("never throws when the browser blocks storage, and keeps boards in memory", () => {
    const storage = createSafeBoardStorage(blocked());
    expect(storage.list()).toEqual([]);
    expect(storage.problem?.code).toBe("unavailable");
    const board = makeBoard("a");
    const outcome = storage.put(board);
    expect(outcome).toEqual({
      persisted: false,
      problem: { code: "unavailable", message: UNAVAILABLE_MESSAGE },
    });
    expect(storage.get("a")).toEqual(board);
    expect(storage.list().map((s) => s.id)).toEqual(["a"]);
    storage.setLastOpenId("a");
    expect(storage.getLastOpenId()).toBe("a");
    storage.delete("a");
    expect(storage.get("a")).toBeNull();
  });

  it("reports quota errors clearly and still keeps the board", () => {
    const storage = createSafeBoardStorage(createLocalBoardStorage(() => full));
    const outcome = storage.put(makeBoard("a"));
    expect(outcome).toEqual({ persisted: false, problem: { code: "quota", message: QUOTA_MESSAGE } });
    expect(storage.problem?.code).toBe("quota");
    expect(storage.get("a")?.id).toBe("a");
  });

  it("clears the problem and drops the memory copy once a write succeeds again", () => {
    let full = true;
    const raw = fakeStorage();
    const flaky: BoardStorage = {
      ...createLocalBoardStorage(() => raw),
      put: (board) => {
        if (full) throw new BoardStorageError("quota");
        createLocalBoardStorage(() => raw).put(board);
      },
    };
    const storage = createSafeBoardStorage(flaky);
    expect(storage.put(makeBoard("a")).persisted).toBe(false);
    full = false;
    expect(storage.put(makeBoard("a", { name: "Newer" })).persisted).toBe(true);
    expect(storage.problem).toBeNull();
    expect(storage.get("a")?.name).toBe("Newer");
    expect(storage.list()).toHaveLength(1);
  });

  it("lists browser boards and memory boards together, memory winning for the same id", () => {
    const primary = createMemoryBoardStorage();
    primary.put(makeBoard("a", { name: "Stored" }));
    primary.put(makeBoard("b"));
    const fallback = createMemoryBoardStorage();
    fallback.put(makeBoard("a", { name: "Newer, unsaved" }));
    const storage = createSafeBoardStorage(primary, fallback);
    expect(storage.list().find((s) => s.id === "a")?.name).toBe("Newer, unsaved");
    expect(storage.list()).toHaveLength(2);
  });
});
