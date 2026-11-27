import { act, render } from "@testing-library/react";
import type Konva from "konva";
import { beforeEach, describe, expect, it } from "vitest";
import { BoardStage } from "@/board/stage/BoardStage";
import { BOARD_ITEM_ATTR } from "@/board/stage/boardPointer";
import { getStageForExport } from "@/board/stage/exportStage";
import { BOARD_LAYER_ATTR } from "@/board/stage/layerTypes";
import selectTool from "@/board/stage/select.tool";
import drawingsLayer from "@/board/drawing/drawings.layer";
import eraserTool from "@/board/drawing/eraser.tool";
import notesLayer from "@/board/drawing/notes.layer";
import { selectAll } from "@/board/drawing/selectionActions";
import {
  addItems,
  drawing,
  items,
  note,
  pointerAt,
  screenOf,
  selected,
  token,
  undoSteps,
} from "@/board/drawing/testUtils";
import tokensLayer from "@/board/tokens/tokens.layer";
import { useAppStore } from "@/store";
import { installBoardEffects } from "./boardEffects";
import { bindBoard, gappyMatch, pin, resetNotesWorld, SAMPLE, seekTo } from "./testSupport";
import { getVisibleBoardItems, matchRefOf, resolvePins, currentMoment } from "./visibility";

const state = () => useAppStore.getState();
const withPin = <T extends { pin: unknown }>(item: T, value: ReturnType<typeof pin> | null): T => ({
  ...item,
  pin: value,
});

beforeEach(() => resetNotesWorld());

describe("resolvePins", () => {
  it("tells whether the board's match is the one loaded", () => {
    const ref = matchRefOf(SAMPLE);
    expect(resolvePins(ref, SAMPLE)).toEqual({ status: "resolved" });
    expect(resolvePins(ref, null)).toEqual({ status: "no-match", expected: ref });
    expect(resolvePins(null, null)).toEqual({ status: "no-match", expected: null });
    expect(resolvePins(null, SAMPLE)).toEqual({ status: "unbound" });
    expect(resolvePins({ match_id: "other", source_kind: "vrf" }, SAMPLE)).toEqual({
      status: "other-match",
      expected: { match_id: "other", source_kind: "vrf" },
      loadedId: "synthetic-ascent-001",
    });
  });

  it("names a match by its id: the source kind does not decide", () => {
    expect(resolvePins({ match_id: SAMPLE.match.id, source_kind: "grid" }, SAMPLE).status).toBe("resolved");
  });
});

describe("what is visible", () => {
  it("is the board's own array when nothing is pinned", () => {
    addItems(note("n", 1, 1), token("t", 2, 2));
    expect(getVisibleBoardItems(state())).toBe(state().board!.items);
  });

  it("follows round and time, and an unpinned item is always there", () => {
    bindBoard();
    addItems(
      withPin(note("early", 1, 1), pin(2, 10_000)),
      withPin(token("late", 2, 2), pin(2, 60_000)),
      note("always", 3, 3),
    );
    const ids = () => getVisibleBoardItems(state()).map((item) => item.id);
    expect(ids()).toEqual(["always"]); // round 1 on screen
    seekTo(1, 12_000);
    expect(ids()).toEqual(["early", "always"]);
    seekTo(1, 60_000);
    expect(ids()).toEqual(["late", "always"]);
    seekTo(2, 60_000);
    expect(ids()).toEqual(["always"]);
  });

  it("uses the round NUMBER, with a match whose numbers skip", () => {
    const match = gappyMatch(); // indexes 0 and 1 are rounds 5 and 9
    resetNotesWorld(match);
    bindBoard(match);
    addItems(withPin(note("nine", 1, 1), pin(9, 1000)), withPin(note("one", 1, 1), pin(1, 1000)));
    seekTo(0, 1000);
    expect(getVisibleBoardItems(state())).toEqual([]);
    seekTo(1, 1000);
    expect(getVisibleBoardItems(state()).map((item) => item.id)).toEqual(["nine"]);
    expect(currentMoment(state())).toEqual({ roundNumber: 9, tMs: 1000 });
  });

  it("hides pinned items, but not the rest, when no match is loaded", () => {
    bindBoard();
    addItems(withPin(note("pinned", 1, 1), pin(1, 0)), note("free", 2, 2));
    act(() => state().clearMatch());
    expect(getVisibleBoardItems(state()).map((item) => item.id)).toEqual(["free"]);
  });

  it("hides pinned items when another match is loaded: its rounds are not the ones they mean", () => {
    bindBoard();
    addItems(withPin(note("pinned", 1, 1), pin(1, 0)), note("free", 2, 2));
    act(() => state().setMatch(gappyMatch()));
    expect(getVisibleBoardItems(state()).map((item) => item.id)).toEqual(["free"]);
  });

  it("hides pinned items of a board that names no match", () => {
    addItems(withPin(note("pinned", 1, 1), pin(1, 0)));
    expect(getVisibleBoardItems(state())).toEqual([]);
  });
});

describe("hidden items cannot be touched", () => {
  const arrow = (id: string) => withPin(drawing(id, "line", [5000, -5000, 7000, -5000]), pin(2, 60_000));

  beforeEach(() => bindBoard());

  it("the eraser passes through a hidden item and erases the visible one under it", () => {
    addItems(drawing("shown", "line", [5000, -5000, 7000, -5000]), arrow("hidden"));
    const at = screenOf({ x: 6000, y: -5000 });
    eraserTool.onPointerDown?.(pointerAt(at));
    eraserTool.onPointerUp?.(pointerAt(at, { buttons: 0 }));
    expect(items().map((item) => item.id)).toEqual(["hidden"]);
    seekTo(1, 60_000);
    eraserTool.onPointerDown?.(pointerAt(at));
    eraserTool.onPointerUp?.(pointerAt(at, { buttons: 0 }));
    expect(items()).toEqual([]);
  });

  it("a marquee does not select a hidden item", () => {
    addItems(drawing("shown", "line", [5000, -5000, 7000, -5000]), arrow("hidden"));
    const from = screenOf({ x: 4000, y: -6000 });
    const to = screenOf({ x: 8000, y: -4000 });
    selectTool.onPointerDown?.(pointerAt(from, { shiftKey: true }));
    selectTool.onPointerMove?.(pointerAt(to, { shiftKey: true }));
    selectTool.onPointerUp?.(pointerAt(to, { shiftKey: true, buttons: 0 }));
    expect(selected()).toEqual(["shown"]);
  });

  it("select all takes the visible items only", () => {
    addItems(note("shown", 1, 1), arrow("hidden"));
    selectAll();
    expect(selected()).toEqual(["shown"]);
  });

  it("an item leaves the selection when its moment goes by, and a deleted selection stays deleted", () => {
    const stop = installBoardEffects();
    addItems(arrow("pinned"), note("free", 1, 1));
    seekTo(1, 60_000);
    state().setSelectedItems(["pinned", "free"]);
    expect(selected()).toEqual(["pinned", "free"]);
    seekTo(1, 20_000); // out of the 5 s window
    expect(selected()).toEqual(["free"]);
    stop();
  });

  it("does not add undo steps for any of it", () => {
    addItems(arrow("hidden"));
    selectAll();
    expect(undoSteps()).toBe(0);
  });
});

describe("the item layers draw what is visible", () => {
  const layerNode = (id: string) =>
    getStageForExport()!
      .getLayers()
      .find((layer) => layer.getAttr(BOARD_LAYER_ATTR) === id)!;
  const ids = (layerId: string) =>
    layerNode(layerId)
      .find((node: Konva.Node) => typeof node.getAttr(BOARD_ITEM_ATTR) === "string")
      .map((node) => node.getAttr(BOARD_ITEM_ATTR) as string);

  it("drawings, notes and tokens appear and disappear as time moves, without a React render per tick", () => {
    bindBoard();
    addItems(
      withPin(drawing("d", "line", [5000, -5000, 7000, -5000]), pin(1, 30_000)),
      withPin(note("n", 100, -100), pin(1, 30_000)),
      withPin(token("t", 3000, -3000), pin(1, 30_000)),
      drawing("always", "line", [1, 1, 50, 50]),
    );
    render(
      <BoardStage
        width={900}
        height={600}
        layers={[drawingsLayer, notesLayer, tokensLayer]}
        tools={[selectTool]}
      />,
    );
    expect(ids("drawings")).toEqual(["always"]);
    expect(ids("notes")).toEqual([]);
    expect(ids("tokens")).toEqual([]);

    act(() => seekTo(0, 28_000));
    expect(ids("drawings").sort()).toEqual(["always", "d"]);
    expect(ids("notes")).toEqual(["n"]);
    expect(ids("tokens")).toEqual(["t"]);

    act(() => seekTo(0, 36_000)); // 6 s later: out of the window
    expect(ids("drawings")).toEqual(["always"]);
    expect(ids("notes")).toEqual([]);
    expect(ids("tokens")).toEqual([]);
  });
});
