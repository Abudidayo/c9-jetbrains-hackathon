import { act, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type Konva from "konva";
import type * as BoardPointerModule from "@/board/stage/boardPointer";
import type { Drawing } from "@/contract/board-doc";
import { useAppStore } from "@/store";
import { BoardStage } from "@/board/stage/BoardStage";
import { getStageForExport } from "@/board/stage/exportStage";
import { BOARD_ITEM_ATTR } from "@/board/stage/boardPointer";
import { BOARD_LAYER_ATTR, LAYER_ORDER } from "@/board/stage/layerTypes";
import selectTool from "@/board/stage/select.tool";
import arrowTool from "./arrow.tool";
import drawingsLayer from "./drawings.layer";
import notesLayer from "./notes.layer";
import selectionLayer from "./selection.layer";
import { useDrawingStore } from "./drawingStore";
import { addItems, drawing, items, note, resetBoard, token } from "./testUtils";

const boardItemSpy = vi.hoisted(() => vi.fn());
vi.mock("@/board/stage/boardPointer", async (original) => {
  const actual = await original<typeof BoardPointerModule>();
  return {
    ...actual,
    boardItem: (id: string) => {
      boardItemSpy(id);
      return actual.boardItem(id);
    },
  };
});

const LAYERS = [drawingsLayer, notesLayer, selectionLayer];
const TOOLS = [selectTool, arrowTool];

beforeEach(() => {
  resetBoard(0);
  boardItemSpy.mockClear();
});

const layerNode = (id: string) =>
  getStageForExport()!
    .getLayers()
    .find((layer) => layer.getAttr(BOARD_LAYER_ATTR) === id)!;
const attrOf = (node: Konva.Node, name: string): unknown => node.getAttr(name);
const itemNodes = (layerId: string) =>
  layerNode(layerId).find((node: Konva.Node) => typeof node.getAttr(BOARD_ITEM_ATTR) === "string");

describe("the drawing layers", () => {
  it("register in their slots: drawings 500, notes 600, selection feedback on top", () => {
    expect(drawingsLayer).toMatchObject({ id: "drawings", order: LAYER_ORDER.drawings });
    expect(notesLayer).toMatchObject({ id: "notes", order: LAYER_ORDER.notes });
    expect(selectionLayer).toMatchObject({ order: LAYER_ORDER.overlays, listening: false });
  });

  it("render every drawing and note, each outermost node marked with its item id", () => {
    addItems(
      drawing("d1", "arrow", [5000, -5000, 6000, -6000]),
      drawing("d2", "freehand", [1, 1, 5, 5, 9, 2]),
      note("n1", 100, -100),
      token("t", 1, 1),
    );
    render(<BoardStage width={900} height={600} layers={LAYERS} tools={TOOLS} />);
    expect(itemNodes("drawings").map((n) => attrOf(n, BOARD_ITEM_ATTR))).toEqual(["d1", "d2"]);
    expect(itemNodes("notes").map((n) => attrOf(n, BOARD_ITEM_ATTR))).toEqual(["n1"]);
  });

  it("follow the store: added, changed and removed items", () => {
    render(<BoardStage width={900} height={600} layers={LAYERS} tools={TOOLS} />);
    expect(itemNodes("drawings")).toHaveLength(0);
    act(() => useAppStore.getState().addBoardItems([drawing("d1", "line", [1, 1, 5, 5]), note("n", 1, 1)]));
    expect(itemNodes("drawings")).toHaveLength(1);
    act(() =>
      useAppStore
        .getState()
        .updateBoardItem("d1", (item) => (item.kind === "drawing" ? { ...item, color: "#FFFFFF" } : item)),
    );
    expect((attrOf(itemNodes("drawings")[0]!, "drawing") as Drawing).color).toBe("#FFFFFF");
    act(() => useAppStore.getState().removeBoardItems(["d1", "n"]));
    expect(itemNodes("drawings")).toHaveLength(0);
    expect(itemNodes("notes")).toHaveLength(0);
  });

  it("hide the note being edited", () => {
    addItems(note("n1", 100, -100));
    render(<BoardStage width={900} height={600} layers={LAYERS} tools={TOOLS} />);
    expect(itemNodes("notes")).toHaveLength(1);
    act(() =>
      useDrawingStore
        .getState()
        .setNoteEditor({ id: "n1", isNew: false, x: 0, y: 0, color: "#fff", text: "", original: "" }),
    );
    expect(itemNodes("notes")).toHaveLength(0);
  });

  it("draw selection outlines for drawings and notes, never for tokens, and the marquee", () => {
    addItems(drawing("d", "arrow", [5000, -5000, 6000, -6000]), note("n", 100, -100), token("t", 1, 1));
    render(<BoardStage width={900} height={600} layers={LAYERS} tools={TOOLS} />);
    const shapes = () => layerNode("drawing-selection").find("Shape");
    expect(shapes()).toHaveLength(0);
    act(() => useAppStore.getState().setSelectedItems(["d", "n", "t"]));
    expect(shapes()).toHaveLength(2);
    act(() => useDrawingStore.getState().setMarquee({ a: { x: 0, y: 0 }, b: { x: 100, y: 100 } }));
    expect(shapes()).toHaveLength(3);
  });

  it("keep drawings in game space: moving the item moves the shape's points, the view does not", () => {
    addItems(drawing("d", "line", [5000, -5000, 6000, -6000]));
    render(<BoardStage width={900} height={600} layers={LAYERS} tools={TOOLS} />);
    const before = attrOf(itemNodes("drawings")[0]!, "stagePoints");
    act(() => useAppStore.getState().zoomBy(2));
    act(() => useAppStore.getState().setViewRotation(180));
    expect(attrOf(itemNodes("drawings")[0]!, "stagePoints")).toEqual(before);
  });
});

describe("drawing with the stage", () => {
  const container = () => getStageForExport()!.container();
  const fire = (type: string, x: number, y: number, init: PointerEventInit = {}) =>
    act(() => {
      container().dispatchEvent(
        new PointerEvent(type, {
          clientX: x,
          clientY: y,
          pointerId: 1,
          pointerType: "mouse",
          isPrimary: true,
          bubbles: true,
          cancelable: true,
          buttons: type === "pointerup" ? 0 : 1,
          ...init,
        }),
      );
    });

  it("a drag with the arrow tool through the real stage input makes an arrow", () => {
    act(() => useAppStore.getState().setActiveTool("arrow"));
    render(<BoardStage width={900} height={600} layers={LAYERS} tools={TOOLS} />);
    fire("pointerdown", 300, 300);
    fire("pointermove", 380, 330);
    fire("pointermove", 460, 360);
    fire("pointerup", 460, 360);
    expect(items()).toHaveLength(1);
    expect(items()[0]).toMatchObject({ kind: "drawing", shape: "arrow" });
    expect(itemNodes("drawings")).toHaveLength(1);
    expect(useAppStore.getState().boardPast).toHaveLength(1);
    // The tool stays active.
    expect(useAppStore.getState().activeToolId).toBe("arrow");
  });

  it("switching tools mid-stroke cancels it cleanly", () => {
    act(() => useAppStore.getState().setActiveTool("arrow"));
    render(<BoardStage width={900} height={600} layers={LAYERS} tools={TOOLS} />);
    fire("pointerdown", 300, 300);
    fire("pointermove", 380, 330);
    expect(items()).toHaveLength(1);
    act(() => useAppStore.getState().setActiveTool("select"));
    expect(items()).toHaveLength(0);
    expect(useAppStore.getState().boardGestureBase).toBeNull();
  });

  it("a second finger cancels the stroke", () => {
    act(() => useAppStore.getState().setActiveTool("arrow"));
    render(<BoardStage width={900} height={600} layers={LAYERS} tools={TOOLS} />);
    fire("pointerdown", 300, 300, { pointerType: "touch", pointerId: 1 });
    fire("pointermove", 380, 330, { pointerType: "touch", pointerId: 1 });
    expect(items()).toHaveLength(1);
    fire("pointerdown", 500, 330, { pointerType: "touch", pointerId: 2, isPrimary: false });
    expect(items()).toHaveLength(0);
    expect(useAppStore.getState().boardPast).toHaveLength(0);
  });

  it("re-renders only the item being drawn on each pointer move, not every drawing", async () => {
    addItems(
      ...Array.from({ length: 12 }, (_, i) =>
        drawing(`d${i}`, "line", [1000 * i, -1000, 1000 * i + 500, -2000]),
      ),
    );
    act(() => useAppStore.getState().setActiveTool("arrow"));
    render(<BoardStage width={900} height={600} layers={LAYERS} tools={TOOLS} />);
    // Let anything deferred after mounting (effects, the first view fit) settle before counting.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    fire("pointerdown", 300, 300);
    boardItemSpy.mockClear();
    for (let i = 1; i <= 12; i++) fire("pointermove", 300 + i * 6, 300 + i * 3);
    // The drawn arrow renders about once per move. The 12 other drawings may re-render at most once in all (a late
    // geometry change); re-rendering them on every move would be 12 x 12 = 144 calls.
    const others = boardItemSpy.mock.calls.filter(([id]) => String(id).startsWith("d")).length;
    expect(others).toBeLessThanOrEqual(12);
    expect(boardItemSpy.mock.calls.length - others).toBeLessThanOrEqual(24);
    fire("pointerup", 420, 360);
  });
});
