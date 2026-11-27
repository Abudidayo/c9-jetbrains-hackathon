import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardDoc } from "@/contract/board-doc";
import { validateBoardDoc } from "@/contract/validate";
import { getMapByName } from "@/maps";
import { useAppStore } from "@/store";
import { createEmptyBoard } from "@/store/boardSlice";
import { AUTOSAVE_DELAY_MS } from "./autosave";
import { MAX_IMPORT_BYTES, serializeBoard } from "./boardFile";
import {
  createLocalBoardStorage,
  createMemoryBoardStorage,
  createSafeBoardStorage,
  type SafeBoardStorage,
} from "./boardStorage";
import {
  DEFAULT_BOARD_NAME,
  MAX_BOARD_NAME_LENGTH,
  createBoardPersistence,
  type BoardPersistence,
} from "./persistence";
import { usePersistenceStore } from "./persistenceStore";
import { containing, fakeStorage, makeBoard, sampleBoard } from "./testSupport";

const bind = getMapByName("Bind")!;
const board = () => useAppStore.getState().board!;
const status = () => usePersistenceStore.getState().saveStatus;
const edit = (text = "note") =>
  useAppStore
    .getState()
    .addBoardItems([
      { kind: "note", id: crypto.randomUUID(), text, x: 1, y: 1, color: "#FFFFFF", pin: null },
    ]);

let raw: Storage;
let storage: SafeBoardStorage;
let persistence: BoardPersistence;
let stop: (() => void) | null;

function boot(options: { raw?: Storage } = {}) {
  raw = options.raw ?? raw;
  storage = createSafeBoardStorage(
    createLocalBoardStorage(() => raw),
    createMemoryBoardStorage(),
  );
  persistence = createBoardPersistence({ storage });
  stop = persistence.start();
}

beforeEach(() => {
  vi.useFakeTimers();
  useAppStore.setState(useAppStore.getInitialState(), true);
  usePersistenceStore.setState(usePersistenceStore.getInitialState(), true);
  raw = fakeStorage();
  boot();
});

afterEach(() => {
  stop?.();
  stop = null;
  vi.useRealTimers();
});

describe("the untouched board", () => {
  it("uses the name the board slice gives a new board", () => {
    expect(createEmptyBoard({ id: "x", name: "Y" }).name).toBe(DEFAULT_BOARD_NAME);
  });

  it("is not saved, so it leaves no clutter", () => {
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 3);
    useAppStore.getState().setBoardMap(bind);
    useAppStore.getState().setBoardOrientation("defense");
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 3);
    expect(storage.list()).toEqual([]);
    expect(status()).toBe("idle");
  });

  it("is saved once it has an item or a name", () => {
    edit();
    expect(status()).toBe("saving");
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    expect(status()).toBe("saved");
    expect(storage.list()).toHaveLength(1);
    expect(storage.getLastOpenId()).toBe(board().id);
  });

  it("keeps saving a saved board that was emptied again", () => {
    edit();
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    useAppStore.getState().clearBoardItems();
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    expect(storage.get(board().id)?.items).toEqual([]);
  });
});

describe("autosave", () => {
  it("saves the board shortly after it changes and shows the status", () => {
    edit("one");
    expect(status()).toBe("saving");
    expect(storage.get(board().id)).toBeNull();
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    expect(status()).toBe("saved");
    expect(storage.get(board().id)).toEqual(board());
  });

  it("saves a rename, a map change and an orientation change", () => {
    edit();
    persistence.renameBoard("Renamed");
    useAppStore.getState().setBoardMap(bind);
    useAppStore.getState().setBoardOrientation("defense");
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    expect(storage.get(board().id)).toMatchObject({
      name: "Renamed",
      map: { name: "Bind" },
      orientation: "defense",
    });
  });

  it("flushes a waiting change when the page is hidden", () => {
    edit();
    window.dispatchEvent(new Event("pagehide"));
    expect(storage.get(board().id)).toEqual(board());
    expect(status()).toBe("saved");
  });

  it("is not triggered by panning or zooming", () => {
    edit();
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    useAppStore.getState().panBy(10, 10);
    useAppStore.getState().zoomBy(1.25);
    expect(status()).toBe("saved");
  });
});

describe("reopening the last board", () => {
  it("restores it on start", () => {
    const saved = makeBoard("saved-1", { name: "Saved earlier" });
    storage.put(saved);
    storage.setLastOpenId("saved-1");
    stop?.();
    useAppStore.setState(useAppStore.getInitialState(), true);
    boot();
    expect(board()).toEqual(saved);
    expect(status()).toBe("saved");
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 2);
    expect(storage.get("saved-1")).toEqual(saved); // restoring did not rewrite it
  });

  it("keeps the empty board when nothing was open before or the board is gone", () => {
    const initial = board();
    expect(initial.name).toBe(DEFAULT_BOARD_NAME);
    storage.setLastOpenId("missing");
    stop?.();
    boot();
    expect(board()).toBe(initial);
  });

  it("starting twice (React StrictMode) restores once and leaves the board alone", () => {
    storage.put(makeBoard("saved-1"));
    storage.setLastOpenId("saved-1");
    stop?.();
    useAppStore.setState(useAppStore.getInitialState(), true);
    boot();
    const first = board();
    const stopSecond = persistence.start();
    expect(board()).toBe(first);
    stopSecond();
  });

  it("does not replace a board the person already started", () => {
    storage.put(makeBoard("saved-1"));
    storage.setLastOpenId("saved-1");
    stop?.();
    useAppStore.setState(useAppStore.getInitialState(), true);
    edit("mine");
    const mine = board();
    boot();
    expect(board()).toBe(mine);
  });
});

describe("listing", () => {
  it("lists the saved boards, most recently edited first, after flushing a waiting change", () => {
    storage.put(makeBoard("old", { updated_at: "2026-11-01T00:00:00Z" }));
    storage.put(makeBoard("mid", { updated_at: "2026-11-10T00:00:00Z" }));
    edit();
    const listed = persistence.listBoards();
    expect(listed.map((b) => b.id)).toEqual([board().id, "mid", "old"]);
    expect(listed[0]).toMatchObject({ itemCount: 1, mapName: "Ascent" });
  });
});

describe("new, open and delete", () => {
  it("opens another board: replaces the board, resets history and selection, and remembers it", () => {
    storage.put(makeBoard("other", { name: "Other" }));
    edit();
    useAppStore.getState().setSelectedItems([board().items[0]!.id]);
    const firstId = board().id;
    expect(persistence.openBoard("other")).toBe(true);
    expect(board().id).toBe("other");
    expect(useAppStore.getState().boardPast).toEqual([]);
    expect(useAppStore.getState().selectedItemIds).toEqual([]);
    expect(storage.getLastOpenId()).toBe("other");
    expect(storage.get(firstId)).not.toBeNull(); // the board left behind was saved first
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 2);
    expect(status()).toBe("saved");
  });

  it("says so when a board cannot be opened and changes nothing", () => {
    const before = board();
    expect(persistence.openBoard("nope")).toBe(false);
    expect(board()).toBe(before);
    expect(usePersistenceStore.getState().notice).toMatchObject({ tone: "error" });
  });

  it("starts a new empty board on the same map and side, keeping the old one", () => {
    useAppStore.getState().setBoardMap(bind);
    useAppStore.getState().setBoardOrientation("defense");
    edit();
    const oldId = board().id;
    persistence.newBoard();
    expect(board()).toMatchObject({
      name: DEFAULT_BOARD_NAME,
      items: [],
      orientation: "defense",
      map: { name: "Bind" },
    });
    expect(board().id).not.toBe(oldId);
    expect(storage.get(oldId)).not.toBeNull();
    expect(status()).toBe("idle");
    expect(validateBoardDoc(board()).ok).toBe(true);
  });

  it("deletes another board", () => {
    storage.put(makeBoard("other", { name: "Other" }));
    const current = board();
    expect(persistence.deleteBoard("other")).toBe(true);
    expect(storage.get("other")).toBeNull();
    expect(board()).toBe(current);
    expect(usePersistenceStore.getState().notice?.message).toBe('Deleted "Other".');
  });

  it("deletes the open board, leaves a new empty one, and a waiting write does not bring it back", () => {
    edit();
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    edit("again"); // a change is waiting
    const doomed = board();
    expect(persistence.deleteBoard(doomed.id)).toBe(true);
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 3);
    expect(storage.get(doomed.id)).toBeNull();
    expect(board().id).not.toBe(doomed.id);
    expect(board().items).toEqual([]);
  });

  it("reports a board the browser would not delete", () => {
    storage.put(makeBoard("stuck"));
    const sticky = fakeStorage();
    const original = sticky.removeItem.bind(sticky);
    sticky.removeItem = (key) => {
      if (key.endsWith("stuck")) throw new DOMException("no", "SecurityError");
      original(key);
    };
    stop?.();
    raw = sticky;
    boot();
    storage.put(makeBoard("stuck"));
    expect(persistence.deleteBoard("stuck")).toBe(false);
    expect(usePersistenceStore.getState().notice).toMatchObject({
      tone: "error",
      message: containing("could not be deleted"),
    });
  });
});

describe("rename", () => {
  it("renames, trims and bumps the edit time", () => {
    const before = board().updated_at;
    vi.advanceTimersByTime(1000);
    expect(persistence.renameBoard("  New name  ")).toBe(true);
    expect(board().name).toBe("New name");
    expect(board().updated_at > before).toBe(true);
    expect(validateBoardDoc(board()).ok).toBe(true);
  });

  it("refuses an empty name and cuts a long one to the schema's limit", () => {
    expect(persistence.renameBoard("   ")).toBe(false);
    expect(board().name).toBe(DEFAULT_BOARD_NAME);
    persistence.renameBoard("x".repeat(500));
    expect(board().name).toHaveLength(MAX_BOARD_NAME_LENGTH);
    expect(validateBoardDoc(board()).ok).toBe(true);
  });

  it("does not add an undo step", () => {
    persistence.renameBoard("Name");
    expect(useAppStore.getState().boardPast).toEqual([]);
  });
});

describe("duplicate", () => {
  it("opens a saved copy with a new id and a copy suffix, and leaves the original", () => {
    useAppStore.getState().replaceBoard(sampleBoard());
    const original = board();
    persistence.duplicateBoard();
    const copy = board();
    expect(copy.id).not.toBe(original.id);
    expect(copy.name).toBe("Sample: A execute notes copy");
    expect(copy.items).toEqual(original.items);
    expect(copy.created_at >= original.created_at).toBe(true);
    expect(storage.get(copy.id)).toEqual(copy);
    expect(storage.getLastOpenId()).toBe(copy.id);
    expect(status()).toBe("saved");
    expect(validateBoardDoc(copy).ok).toBe(true);
  });

  it("keeps the name within the limit", () => {
    persistence.renameBoard("y".repeat(200));
    persistence.duplicateBoard();
    expect(board().name).toHaveLength(MAX_BOARD_NAME_LENGTH);
    expect(board().name.endsWith(" copy")).toBe(true);
  });

  it("does not share items with the original", () => {
    useAppStore.getState().replaceBoard(sampleBoard());
    const originalItems = board().items;
    persistence.duplicateBoard();
    expect(board().items).not.toBe(originalItems);
  });
});

describe("import", () => {
  const text = (doc: BoardDoc) => JSON.stringify(doc);

  it("imports a valid board and makes it the open board", () => {
    const result = persistence.importBoardText(text(sampleBoard()));
    expect(result).toMatchObject({ ok: true, gotNewId: false, persisted: true });
    expect(board()).toEqual(sampleBoard());
    expect(storage.get("board-sample-001")).toEqual(sampleBoard());
    expect(storage.getLastOpenId()).toBe("board-sample-001");
    expect(status()).toBe("saved");
    expect(useAppStore.getState().boardPast).toEqual([]);
  });

  it("gives a board whose id already exists a new id and never overwrites", () => {
    storage.put(makeBoard("board-sample-001", { name: "Mine, do not touch" }));
    const result = persistence.importBoardText(text(sampleBoard()));
    expect(result).toMatchObject({ ok: true, gotNewId: true });
    expect(board().id).not.toBe("board-sample-001");
    expect(board()).toEqual({ ...sampleBoard(), id: board().id });
    expect(storage.get("board-sample-001")?.name).toBe("Mine, do not touch");
    expect(storage.list()).toHaveLength(2);
  });

  it("also treats the open, not yet saved board's id as taken", () => {
    const open = board();
    const result = persistence.importBoardText(text({ ...sampleBoard(), id: open.id }));
    expect(result).toMatchObject({ ok: true, gotNewId: true });
    expect(board().id).not.toBe(open.id);
  });

  it.each([
    ["not JSON", "hello world"],
    ["not a board", "[1, 2, 3]"],
    ["an unknown version", JSON.stringify({ ...sampleBoard(), schema_version: "7.0.0" })],
    ["a board with unknown fields", JSON.stringify({ ...sampleBoard(), rounds: [] })],
    ["a board with a bad item", JSON.stringify({ ...sampleBoard(), items: [{ kind: "token" }] })],
  ])("changes nothing when the file is %s", (_label, content) => {
    edit();
    const before = board();
    const savedBefore = storage.list().length;
    const result = persistence.importBoardText(content);
    expect(result.ok).toBe(false);
    expect(board()).toBe(before);
    expect(storage.list()).toHaveLength(savedBefore);
  });

  it("rejects a file that is not .json or is too big before reading it", async () => {
    const read = vi.fn(() => Promise.resolve("{}"));
    const png = { name: "a.png", size: 5, text: read } as unknown as File;
    const huge = { name: "a.json", size: MAX_IMPORT_BYTES + 1, text: read } as unknown as File;
    await expect(persistence.importBoardFile(png)).resolves.toMatchObject({
      ok: false,
      title: containing("not a .json"),
    });
    await expect(persistence.importBoardFile(huge)).resolves.toMatchObject({
      ok: false,
      title: containing("limit"),
    });
    expect(read).not.toHaveBeenCalled();
  });

  it("reads a file", async () => {
    const file = new File([text(sampleBoard())], "x.motifboard.json", { type: "application/json" });
    await expect(persistence.importBoardFile(file)).resolves.toMatchObject({ ok: true });
    expect(board().id).toBe("board-sample-001");
  });

  it("keeps working when the browser cannot save the imported board", () => {
    stop?.();
    boot({ raw: fakeStorage({ quotaBytes: 10 }) });
    const result = persistence.importBoardText(text(sampleBoard()));
    expect(result).toMatchObject({ ok: true, persisted: false });
    expect(board().id).toBe("board-sample-001");
    expect(status()).toBe("not-saved");
  });
});

describe("export and import round trip", () => {
  it("export then import gives a deep-equal BoardDoc", () => {
    useAppStore.getState().replaceBoard(sampleBoard());
    const exported = serializeBoard(board());
    persistence.deleteBoard(board().id);
    persistence.importBoardText(exported);
    expect(board()).toEqual(sampleBoard());
  });

  it("round-trips a board made in the app, with every item kind and pins", () => {
    const made = { ...sampleBoard(), id: "made", synthetic: undefined } as BoardDoc;
    delete (made as { synthetic?: boolean }).synthetic;
    useAppStore.getState().replaceBoard(made);
    persistence.renameBoard("Round trip");
    const exported = serializeBoard(board());
    const before = board();
    persistence.newBoard();
    persistence.deleteBoard("made");
    persistence.importBoardText(exported);
    expect(board()).toEqual(before);
  });

  it("downloads a file named after the board holding exactly the BoardDoc", async () => {
    const downloads: { name: string; blob: Blob }[] = [];
    const created = vi.fn((blob: Blob) => (downloads.push({ name: "", blob }), "blob:test"));
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: created, revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloads[downloads.length - 1]!.name = this.download;
    });
    useAppStore.getState().replaceBoard(sampleBoard());
    expect(persistence.exportBoardFile()).toBe("Sample- A execute notes.motifboard.json");
    expect(downloads[0]!.name).toBe("Sample- A execute notes.motifboard.json");
    expect(JSON.parse(await downloads[0]!.blob.text())).toEqual(sampleBoard());
    click.mockRestore();
    vi.unstubAllGlobals();
  });
});

describe("when the browser will not store anything", () => {
  beforeEach(() => {
    stop?.();
    useAppStore.setState(useAppStore.getInitialState(), true);
    usePersistenceStore.setState(usePersistenceStore.getInitialState(), true);
    boot({ raw: fakeStorage({ throwOn: "all" }) });
  });

  it("shows the calm not-saved state from the start and keeps everything working in memory", () => {
    expect(status()).toBe("not-saved");
    expect(usePersistenceStore.getState().problem?.code).toBe("unavailable");
    edit();
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    expect(status()).toBe("not-saved");
    persistence.renameBoard("Still here");
    persistence.duplicateBoard();
    expect(board().name).toBe("Still here copy");
    expect(persistence.listBoards()).toHaveLength(2);
    persistence.newBoard();
    expect(persistence.openBoard(persistence.listBoards()[0]!.id)).toBe(true);
    expect(persistence.deleteBoard(board().id)).toBe(true);
  });

  it("reports a full storage as such", () => {
    stop?.();
    boot({ raw: fakeStorage({ quotaBytes: 20 }) });
    edit();
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    expect(status()).toBe("not-saved");
    expect(usePersistenceStore.getState().problem).toMatchObject({
      code: "quota",
      message: containing("storage is full"),
    });
  });

  it("recovers when storage works again", () => {
    stop?.();
    const flaky = fakeStorage();
    let broken = true;
    const write = flaky.setItem.bind(flaky);
    flaky.setItem = (key, value) => {
      if (broken) throw new DOMException("full", "QuotaExceededError");
      write(key, value);
    };
    boot({ raw: flaky });
    edit();
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    expect(status()).toBe("not-saved");
    broken = false;
    edit("more");
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
    expect(status()).toBe("saved");
  });
});
