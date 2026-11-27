import { beforeEach, describe, expect, it } from "vitest";
import boardSample from "@fixtures/board-doc.sample.json";
import type { BoardDoc } from "@/contract/board-doc";
import { validateBoardDoc } from "@/contract/validate";
import { getMapByName } from "@/maps";
import { createEmptyBoard } from "./boardSlice";
import { useAppStore } from "./index";

const ascent = getMapByName("Ascent")!;
const bind = getMapByName("Bind")!;
const { synthetic: _synthetic, ...sampleDoc } = boardSample as unknown as BoardDoc;

const expectValid = () => {
  const board = useAppStore.getState().board;
  expect(board).not.toBeNull();
  const result = validateBoardDoc(board);
  expect(result.ok ? [] : result.errors).toEqual([]);
};

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
});

describe("the current board", () => {
  it("exists at start, is empty and valid", () => {
    const board = useAppStore.getState().board!;
    expect(board.items).toEqual([]);
    expect(board.map.name).toBe("Ascent");
    expect(board.map.id).toBe(ascent.id);
    expect(board.orientation).toBe("attack");
    expectValid();
  });

  it("gets a fresh id each time a board is created", () => {
    expect(createEmptyBoard(ascent).id).not.toBe(createEmptyBoard(ascent).id);
  });

  it("stays valid after every action", () => {
    const state = () => useAppStore.getState();
    state().setBoardMap(bind);
    expectValid();
    expect(state().board?.map).toEqual({ id: bind.id, name: "Bind" });

    state().setBoardOrientation("defense");
    expectValid();
    expect(state().board?.orientation).toBe("defense");

    state().replaceBoard(sampleDoc);
    expectValid();
    expect(state().board?.items.length).toBeGreaterThan(0);

    state().setBoardMap(bind, { clearItems: false });
    expectValid();
    expect(state().board?.items.length).toBeGreaterThan(0);

    state().setBoardMap(ascent, { clearItems: true });
    expectValid();
    expect(state().board?.items).toEqual([]);

    state().replaceBoard(sampleDoc);
    state().clearBoardItems();
    expectValid();
    expect(state().board?.items).toEqual([]);
  });

  it("updates updated_at on change and leaves created_at alone", async () => {
    const before = useAppStore.getState().board!;
    await new Promise((resolve) => setTimeout(resolve, 5));
    useAppStore.getState().setBoardOrientation("defense");
    const after = useAppStore.getState().board!;
    expect(after.created_at).toBe(before.created_at);
    expect(after.updated_at > before.updated_at).toBe(true);
  });

  it("does nothing (same object) when nothing changes", () => {
    const before = useAppStore.getState().board;
    useAppStore.getState().setBoardOrientation("attack");
    useAppStore.getState().clearBoardItems();
    expect(useAppStore.getState().board).toBe(before);
  });

  it("ignores map and orientation changes when there is no board", () => {
    useAppStore.getState().replaceBoard(null);
    useAppStore.getState().setBoardMap(bind);
    useAppStore.getState().setBoardOrientation("defense");
    expect(useAppStore.getState().board).toBeNull();
  });
});

describe("setBoardMatchRef", () => {
  it("names the match the pins refer to, adds no undo step, and leaves the board valid", () => {
    const before = useAppStore.getState().board!;
    useAppStore.getState().setBoardMatchRef({ match_id: "m-1", source_kind: "vrf" });
    expect(useAppStore.getState().board?.match_ref).toEqual({ match_id: "m-1", source_kind: "vrf" });
    expect(useAppStore.getState().board!.updated_at >= before.updated_at).toBe(true);
    expect(useAppStore.getState().boardPast).toHaveLength(0);
    expectValid();
  });

  it("does nothing for the same ref (no new board object), and can clear it", () => {
    const set = useAppStore.getState().setBoardMatchRef;
    set({ match_id: "m-1", source_kind: "grid" });
    const named = useAppStore.getState().board;
    set({ match_id: "m-1", source_kind: "grid" });
    expect(useAppStore.getState().board).toBe(named);
    set(null);
    expect(useAppStore.getState().board?.match_ref).toBeNull();
  });
});
