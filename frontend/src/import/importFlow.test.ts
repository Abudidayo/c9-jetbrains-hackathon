import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBoardPersistence, setBoardPersistence } from "@/board/persistence/persistence";
import { createMemoryBoardStorage, createSafeBoardStorage } from "@/board/persistence/boardStorage";
import { makeBoard } from "@/board/persistence/testSupport";
import { useAppStore } from "@/store";
import { createEmptyBoard } from "@/store/boardSlice";
import {
  answerBoardQuestion,
  cancelActivity,
  closeImportDialog,
  importDroppedFiles,
  openImportDialog,
  openSampleMatch,
  openStoredMatch,
  refreshLibrary,
  removeStoredMatch,
  restoreMatchOnStart,
  retryLastImport,
  startImport,
} from "./importFlow";
import { useImportStore } from "./importStore";
import { setMatchStorage } from "./storage";
import {
  createMemoryMatchStorage,
  createSafeMatchStorage,
  MatchStorageError,
  type MatchStorage,
  type SafeMatchStorage,
} from "./storage/matchStorage";
import { BIND, deferred, fileOf, makeMatch, matchFile, sampleMatch } from "./testSupport";

const ui = () => useImportStore.getState();
const app = () => useAppStore.getState();

let storage: SafeMatchStorage;

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
  useImportStore.setState(useImportStore.getInitialState(), true);
  storage = createSafeMatchStorage(createMemoryMatchStorage());
  setMatchStorage(storage);
  setBoardPersistence(
    createBoardPersistence({ storage: createSafeBoardStorage(createMemoryBoardStorage()) }),
  );
});

afterEach(() => {
  cancelActivity();
  closeImportDialog();
  setMatchStorage(null);
  setBoardPersistence(null);
  vi.restoreAllMocks();
});

const bindFile = (id = "bind-1") =>
  matchFile(makeMatch({ id, mapId: BIND.id, mapName: BIND.name }), "bind.json");

describe("importing a file", () => {
  it("makes the match current, resets playback, stores it and remembers it as the last open", async () => {
    app().seek(1, 5000);
    await startImport(matchFile(makeMatch({ id: "m1", teams: ["Cloud9", "Sentinels"] })));

    expect(app().match?.match.id).toBe("m1");
    expect(app().matchStatus).toBe("ready");
    expect(app().roundIndex).toBe(0); // playback is back at round 1
    expect(app().tMs).toBe(0);
    const phase = ui().phase;
    expect(phase.kind).toBe("success");
    if (phase.kind === "success") {
      expect(phase.persisted).toBe(true);
      expect(phase.replaced).toBe(false);
      expect(phase.summary.teamNames).toEqual(["Cloud9", "Sentinels"]);
    }
    expect((await storage.list()).map((s) => s.id)).toEqual(["m1"]);
    expect(await storage.getLastOpenId()).toBe("m1");
    expect(ui().library?.map((s) => s.id)).toEqual(["m1"]);
  });

  it("accepts the synthetic sample file and keeps it marked synthetic", async () => {
    await startImport(matchFile(sampleMatch(), "sample.json"));
    expect(app().match?.synthetic).toBe(true);
    expect(ui().phase.kind).toBe("success");
  });

  it("importing the same match again replaces the stored copy and says so", async () => {
    await startImport(matchFile(makeMatch({ id: "m1" })));
    await startImport(matchFile(makeMatch({ id: "m1", teams: ["New", "Names"] })));
    const phase = ui().phase;
    expect(phase.kind === "success" && phase.replaced).toBe(true);
    const list = await storage.list();
    expect(list).toHaveLength(1);
    expect(list[0]?.teamNames).toEqual(["New", "Names"]);
  });

  it("a file with an error shows it and leaves the current match untouched", async () => {
    await openSampleMatch();
    const before = app().match;
    await startImport(fileOf('{"schema_version": "0.1.0"}', "bad.json"));
    const phase = ui().phase;
    expect(phase.kind).toBe("error");
    if (phase.kind === "error") {
      expect(phase.code).toBe("invalid_format");
      expect(phase.details.length).toBeGreaterThan(0);
      expect(phase.retryable).toBe(false);
    }
    expect(app().match).toBe(before);
    expect(await storage.list()).toEqual([]);
  });

  it("a .vrf file shows the not-supported message", async () => {
    await startImport(fileOf("binary", "round.vrf", "application/octet-stream"));
    const phase = ui().phase;
    expect(phase.kind === "error" && phase.message).toBe(
      "Replay files (.vrf) are not supported yet in this build.",
    );
    expect(app().match).toBeNull();
  });

  it("a file nobody takes is `unsupported_file` and names what is accepted", async () => {
    await startImport(fileOf("hi", "notes.txt", "text/plain"));
    const phase = ui().phase;
    expect(phase.kind === "error" && phase.code).toBe("unsupported_file");
    expect(phase.kind === "error" && phase.message).toContain(".json");
  });

  it("an unexpected failure is shown as `unknown` and offers a retry", async () => {
    const file = matchFile();
    vi.spyOn(file, "text").mockRejectedValue(new Error("disk on fire"));
    await startImport(file);
    const phase = ui().phase;
    expect(phase.kind === "error" && phase.code).toBe("corrupt");
    expect(phase.kind === "error" && phase.retryable).toBe(true);
    vi.restoreAllMocks();
    retryLastImport(); // reads the same file again; this time `text` works
    await vi.waitFor(() => expect(ui().phase.kind).toBe("success"));
  });

  it("cancelling during the import changes nothing and returns to the start", async () => {
    const file = matchFile();
    const held = deferred<string>();
    vi.spyOn(file, "text").mockReturnValue(held.promise);
    const pending = startImport(file);
    expect(ui().phase.kind).toBe("running");
    cancelActivity();
    expect(ui().phase.kind).toBe("idle");
    held.resolve(JSON.stringify(makeMatch()));
    await pending;
    expect(ui().phase.kind).toBe("idle");
    expect(app().match).toBeNull();
    expect(await storage.list()).toEqual([]);
  });

  it("imports one thing at a time", async () => {
    const file = matchFile();
    const held = deferred<string>();
    vi.spyOn(file, "text").mockReturnValue(held.promise);
    const first = startImport(file);
    await startImport(matchFile(makeMatch({ id: "second" }))); // ignored while the first is running
    held.resolve(JSON.stringify(makeMatch({ id: "first" })));
    await first;
    expect(app().match?.match.id).toBe("first");
  });

  it("a match still imports when the browser is full, and says so", async () => {
    const full: MatchStorage = {
      ...createMemoryMatchStorage(),
      put: () => Promise.reject(new MatchStorageError("quota")),
    };
    setMatchStorage(createSafeMatchStorage(full));
    await startImport(matchFile(makeMatch({ id: "m1" })));
    expect(app().match?.match.id).toBe("m1");
    const phase = ui().phase;
    expect(phase.kind === "success" && phase.persisted).toBe(false);
    expect(ui().storageProblem?.code).toBe("quota");
    expect(ui().library?.[0]?.volatile).toBe(true);
  });

  it("makes no network request", async () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error("no network in this test")));
    vi.stubGlobal("fetch", fetchSpy);
    const beacon = vi.fn(() => false);
    vi.stubGlobal("navigator", { ...navigator, sendBeacon: beacon });
    const open = vi.spyOn(XMLHttpRequest.prototype, "open");
    await startImport(matchFile(makeMatch({ id: "m1" })));
    await openStoredMatch("m1");
    await removeStoredMatch("m1");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(beacon).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("dropping several files explains that one is expected; dropping one imports it", async () => {
    importDroppedFiles([matchFile(), matchFile()]);
    const phase = ui().phase;
    expect(phase.kind === "error" && phase.message).toBe("Drop one match file at a time.");
    expect(ui().open).toBe(true);
    resetAndDrop();
    await vi.waitFor(() => expect(ui().phase.kind).toBe("success"));
  });
});

function resetAndDrop() {
  useImportStore.setState({ phase: { kind: "idle" } });
  importDroppedFiles([matchFile(makeMatch({ id: "dropped" }))]);
}

describe("the board question", () => {
  /** A board with an item on Ascent, tied to nothing: importing a Bind match must ask. */
  function putItemOnBoard() {
    app().replaceBoard(makeBoard("b1"));
  }

  it("does not ask when the board is empty: the board follows the match", async () => {
    await startImport(bindFile());
    expect(ui().phase.kind).toBe("success");
    expect(app().board?.map).toEqual(BIND);
    expect(app().board?.match_ref?.match_id).toBe("bind-1");
  });

  it("does not ask when the board has items and the map is the same", async () => {
    putItemOnBoard();
    await startImport(matchFile(makeMatch({ id: "m1" })));
    expect(ui().phase.kind).toBe("success");
    expect(app().board?.id).toBe("b1");
  });

  it("asks when the board has items on another map; the default is a new board", async () => {
    putItemOnBoard();
    const pending = startImport(bindFile());
    await vi.waitFor(() => expect(ui().phase.kind).toBe("choosing"));
    const phase = ui().phase;
    expect(phase.kind === "choosing" && phase.question).toMatchObject({
      reason: "map",
      boardMapName: "Ascent",
      matchMapName: "Bind",
      itemCount: 1,
    });
    expect(app().match).toBeNull(); // nothing applied yet
    answerBoardQuestion("new");
    await pending;
    expect(app().match?.match.id).toBe("bind-1");
    expect(app().board?.id).not.toBe("b1");
    expect(app().board?.map).toEqual(BIND);
    expect(app().board?.items).toEqual([]);
  });

  it("'Keep this board' sets the match and leaves the board as it was", async () => {
    putItemOnBoard();
    const board = app().board;
    const pending = startImport(bindFile());
    await vi.waitFor(() => expect(ui().phase.kind).toBe("choosing"));
    answerBoardQuestion("keep");
    await pending;
    expect(app().match?.match.id).toBe("bind-1");
    expect(app().board).toBe(board);
    expect(ui().phase.kind).toBe("success");
  });

  it("'Cancel import' changes nothing: no match, no board change, nothing stored", async () => {
    putItemOnBoard();
    const board = app().board;
    const pending = startImport(bindFile());
    await vi.waitFor(() => expect(ui().phase.kind).toBe("choosing"));
    answerBoardQuestion("cancel");
    await pending;
    expect(ui().phase.kind).toBe("idle");
    expect(app().match).toBeNull();
    expect(app().board).toBe(board);
    expect(await storage.list()).toEqual([]);
  });

  it("asks when the board points at another match, even on the same map", async () => {
    app().replaceBoard({
      ...makeBoard("b1"),
      match_ref: { match_id: "other", source_kind: "synthetic" },
    });
    const pending = startImport(matchFile(makeMatch({ id: "m1" })));
    await vi.waitFor(() => expect(ui().phase.kind).toBe("choosing"));
    const phase = ui().phase;
    expect(phase.kind === "choosing" && phase.question.reason).toBe("match");
    answerBoardQuestion("cancel");
    await pending;
  });

  it("closing the dialog while the question is open cancels the import", async () => {
    putItemOnBoard();
    const pending = startImport(bindFile());
    await vi.waitFor(() => expect(ui().phase.kind).toBe("choosing"));
    closeImportDialog();
    await pending;
    expect(ui().open).toBe(false);
    expect(app().match).toBeNull();
  });
});

describe("the library", () => {
  it("opens a stored match, makes it the last open and closes the dialog", async () => {
    await startImport(matchFile(makeMatch({ id: "m1" })));
    await startImport(matchFile(makeMatch({ id: "m2", teams: ["B1", "B2"] })));
    expect(app().match?.match.id).toBe("m2");
    openImportDialog();
    await openStoredMatch("m1");
    expect(app().match?.match.id).toBe("m1");
    expect(await storage.getLastOpenId()).toBe("m1");
    expect(ui().open).toBe(false);
  });

  it("says calmly when a stored match cannot be opened", async () => {
    openImportDialog();
    await openStoredMatch("gone");
    expect(ui().open).toBe(true);
    expect(ui().libraryNotice).toMatchObject({ tone: "error" });
    expect(app().match).toBeNull();
  });

  it("does not open a stored copy of another schema version", async () => {
    const stale = { ...makeMatch({ id: "old" }), schema_version: "0.0.1" } as unknown as ReturnType<
      typeof makeMatch
    >;
    await storage.put(
      {
        id: "old",
        mapName: "Ascent",
        mapId: null,
        teamNames: ["A", "B"],
        rounds: 3,
        sourceKind: "manual",
        synthetic: false,
        importedAt: new Date().toISOString(),
        sizeBytes: 1,
        fileName: null,
        schemaVersion: "0.0.1",
      },
      stale,
    );
    await openStoredMatch("old");
    expect(app().match).toBeNull();
    expect(ui().libraryNotice?.tone).toBe("error");
  });

  it("removes a match, updates the list and says what it did", async () => {
    await startImport(matchFile(makeMatch({ id: "m1", teams: ["Cloud9", "Sentinels"] })));
    await removeStoredMatch("m1");
    expect(ui().library).toEqual([]);
    expect(ui().libraryNotice).toEqual({
      tone: "info",
      message: "Removed Ascent: Cloud9 vs Sentinels from this browser.",
    });
    expect(await storage.getLastOpenId()).toBeNull();
    expect(app().match?.match.id).toBe("m1"); // still open for this visit
  });

  it("loads the sample on demand and forgets the last open match, so the next visit starts on the sample", async () => {
    await startImport(matchFile(makeMatch({ id: "m1" })));
    openImportDialog();
    await openSampleMatch();
    expect(app().match?.match.id).toBe("synthetic-ascent-001");
    expect(app().match?.synthetic).toBe(true);
    expect(await storage.getLastOpenId()).toBeNull();
    expect(ui().open).toBe(false);
  });

  it("lists matches most recent first", async () => {
    await startImport(matchFile(makeMatch({ id: "first" })));
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(Date.now() + 60_000));
    await startImport(matchFile(makeMatch({ id: "second" })));
    vi.useRealTimers();
    await refreshLibrary();
    expect(ui().library?.map((s) => s.id)).toEqual(["second", "first"]);
  });
});

describe("on start", () => {
  it("reopens the last opened match", async () => {
    await startImport(matchFile(makeMatch({ id: "m1", teams: ["Cloud9", "Sentinels"] })));
    useAppStore.setState(useAppStore.getInitialState(), true); // a reload: the store is fresh, the storage is not
    await restoreMatchOnStart();
    expect(app().matchStatus).toBe("ready");
    expect(app().match?.teams[0].name).toBe("Cloud9");
  });

  it("loads the sample when nothing is stored", async () => {
    await restoreMatchOnStart();
    expect(app().match?.match.id).toBe("synthetic-ascent-001");
  });

  it("loads the sample when the last open match is gone", async () => {
    await storage.setLastOpenId("missing");
    await restoreMatchOnStart();
    expect(app().match?.synthetic).toBe(true);
  });

  it("starts its load at once, so the app's own sample loader stands down", async () => {
    const start = restoreMatchOnStart();
    expect(app().matchStatus).toBe("loading");
    await start;
  });

  it("does nothing when a match is already loading or loaded", async () => {
    app().setMatch(makeMatch({ id: "already" }));
    await restoreMatchOnStart();
    expect(app().match?.match.id).toBe("already");
  });

  it("loads the sample even when the browser blocks storage", async () => {
    const blocked: MatchStorage = {
      ...createMemoryMatchStorage(),
      getLastOpenId: () => Promise.reject(new MatchStorageError("unavailable")),
    };
    setMatchStorage(createSafeMatchStorage(blocked));
    await restoreMatchOnStart();
    expect(app().match?.synthetic).toBe(true);
  });
});

describe("dialog state", () => {
  it("opening resets a finished import to the start view, closing cancels what is running", async () => {
    await startImport(fileOf("nope", "bad.json"));
    expect(ui().phase.kind).toBe("error");
    openImportDialog();
    expect(ui().phase.kind).toBe("idle");
    closeImportDialog();
    expect(ui().open).toBe(false);
  });

  it("starting an import opens the dialog", async () => {
    await startImport(matchFile());
    expect(ui().open).toBe(true);
  });
});

void createEmptyBoard;
