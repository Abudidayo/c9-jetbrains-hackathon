import { beforeEach, describe, expect, it } from "vitest";
import { setBoardPersistence } from "@/board/persistence/persistence";
import { createBoardPersistence } from "@/board/persistence/persistence";
import { createMemoryBoardStorage, createSafeBoardStorage } from "@/board/persistence/boardStorage";
import { makeBoard } from "@/board/persistence/testSupport";
import { useAppStore } from "@/store";
import { createEmptyBoard } from "@/store/boardSlice";
import { applyBoardPolicy, decideBoardPolicy, matchMapRef, sameMap, tieBoardToMatch } from "./boardPolicy";
import { BIND, makeMatch } from "./testSupport";

const ASCENT = { id: "7eaecc1b-4337-bbf6-6ab9-04b8f06b3319", name: "Ascent" };
const ascentMatch = (id = "m1") => makeMatch({ id });
const bindMatch = (id = "m2") => makeMatch({ id, mapId: BIND.id, mapName: BIND.name });
const boardWithItems = (map = ASCENT, matchRef: { match_id: string } | null = null) => ({
  ...makeBoard("b1", { map }),
  match_ref: matchRef ? { match_id: matchRef.match_id, source_kind: "synthetic" as const } : null,
});

describe("sameMap", () => {
  it("compares ids when both are known, else names ignoring case", () => {
    expect(sameMap(ASCENT, ASCENT)).toBe(true);
    expect(sameMap(ASCENT, BIND)).toBe(false);
    expect(sameMap({ id: null, name: "ascent" }, ASCENT)).toBe(true);
    expect(sameMap({ id: null, name: "Bind" }, ASCENT)).toBe(false);
    expect(sameMap({ id: "x", name: "Ascent" }, { id: "y", name: "Ascent" })).toBe(false);
  });
});

describe("decideBoardPolicy", () => {
  it("does nothing without a board", () => {
    expect(decideBoardPolicy(null, ascentMatch())).toEqual({ kind: "keep" });
  });

  it("follows the match when the board has no items, whatever its map or name", () => {
    expect(decideBoardPolicy(createEmptyBoard(ASCENT), bindMatch())).toEqual({ kind: "follow" });
    expect(decideBoardPolicy({ ...makeBoard("b", { map: BIND }), items: [] }, ascentMatch())).toEqual({
      kind: "follow",
    });
  });

  it("keeps a board with items that fits: same map, and no match_ref or the same match", () => {
    expect(decideBoardPolicy(boardWithItems(), ascentMatch())).toEqual({ kind: "keep" });
    expect(decideBoardPolicy(boardWithItems(ASCENT, { match_id: "m1" }), ascentMatch("m1"))).toEqual({
      kind: "keep",
    });
  });

  it("asks when a board with items is on another map", () => {
    expect(decideBoardPolicy(boardWithItems(), bindMatch())).toEqual({ kind: "ask", reason: "map" });
  });

  it("asks when a board with items points at another match", () => {
    expect(decideBoardPolicy(boardWithItems(ASCENT, { match_id: "other" }), ascentMatch("m1"))).toEqual({
      kind: "ask",
      reason: "match",
    });
  });

  it("asks with both reasons when the map and the match differ", () => {
    expect(decideBoardPolicy(boardWithItems(ASCENT, { match_id: "other" }), bindMatch())).toEqual({
      kind: "ask",
      reason: "both",
    });
  });
});

describe("matchMapRef", () => {
  it("uses the catalog's id and name when the map is known, else what the match says", () => {
    expect(matchMapRef(bindMatch())).toEqual(BIND);
    expect(matchMapRef(makeMatch({ mapName: "ascent" }))).toEqual(ASCENT);
    expect(matchMapRef(makeMatch({ mapName: "Haven Ruins", mapId: "zzz" }))).toEqual({
      id: "zzz",
      name: "Haven Ruins",
    });
  });
});

describe("applying the decision to the board", () => {
  beforeEach(() => {
    useAppStore.setState(useAppStore.getInitialState(), true);
    setBoardPersistence(
      createBoardPersistence({ storage: createSafeBoardStorage(createMemoryBoardStorage()) }),
    );
  });

  it("follow: an empty board moves to the match's map and is tied to the match, keeping its name", () => {
    useAppStore.getState().replaceBoard({ ...createEmptyBoard(ASCENT), name: "Plan A" });
    const match = bindMatch("m2");
    applyBoardPolicy({ kind: "follow" }, "keep", match);
    const board = useAppStore.getState().board;
    expect(board?.map).toEqual(BIND);
    expect(board?.name).toBe("Plan A");
    expect(board?.match_ref).toEqual({ match_id: "m2", source_kind: "synthetic" });
  });

  it("ask + keep: the board is left exactly as it is", () => {
    const board = boardWithItems();
    useAppStore.getState().replaceBoard(board);
    applyBoardPolicy({ kind: "ask", reason: "map" }, "keep", bindMatch());
    expect(useAppStore.getState().board).toBe(board);
  });

  it("ask + new: opens an empty board for the match and the old board stays saved", () => {
    const board = boardWithItems();
    const storage = createSafeBoardStorage(createMemoryBoardStorage());
    const persistence = createBoardPersistence({ storage });
    setBoardPersistence(persistence);
    const stop = persistence.start(); // autosave is running, as in the app
    useAppStore.getState().replaceBoard(board); // an edit the autosave has not written yet
    applyBoardPolicy({ kind: "ask", reason: "map" }, "new", bindMatch("m2"));
    stop();
    const now = useAppStore.getState().board;
    expect(now?.id).not.toBe(board.id);
    expect(now?.items).toEqual([]);
    expect(now?.map).toEqual(BIND);
    expect(now?.match_ref?.match_id).toBe("m2");
    expect(storage.get(board.id)?.items).toHaveLength(1); // flushed before leaving
  });

  it("tieBoardToMatch leaves a board that is already on the right map on that map", () => {
    useAppStore.getState().replaceBoard(createEmptyBoard(ASCENT));
    tieBoardToMatch(ascentMatch("m9"));
    expect(useAppStore.getState().board?.map).toEqual(ASCENT);
    expect(useAppStore.getState().board?.match_ref?.match_id).toBe("m9");
  });
});
