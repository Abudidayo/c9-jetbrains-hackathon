import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getMapByName, getOrientation, type MapInfo, type Side } from "@/maps";
import { useAppStore } from "@/store";
import { boardItem, findBoardTarget, type BoardPointerEvent, type BoardPointerTool } from "./boardPointer";
import { createGeometry, type BoardGeometry } from "./boardView";
import { pointerTracker } from "./pointerTracker";
import { createStageInteraction, type StageInteraction } from "./StageInteraction";
import { localToScreen } from "./viewMath";

const VIEWPORT = { width: 900, height: 600 };

function mapNamed(name: string): MapInfo {
  const map = getMapByName(name);
  if (!map) throw new Error(name);
  return map;
}

function pointer(type: string, init: PointerEventInit & { x?: number; y?: number } = {}): PointerEvent {
  const { x = 0, y = 0, ...rest } = init;
  return new PointerEvent(type, {
    clientX: x,
    clientY: y,
    pointerId: 1,
    pointerType: "mouse",
    isPrimary: true,
    bubbles: true,
    cancelable: true,
    ...rest,
  });
}

interface Rig {
  element: HTMLDivElement;
  interaction: StageInteraction;
  geometry: BoardGeometry;
  setTool: (tool: BoardPointerTool | undefined) => void;
  hit: { current: ReturnType<typeof findBoardTarget> };
  clock: { now: number };
}

function rig(mapName = "Ascent", side: Side = "attacker", tool?: BoardPointerTool): Rig {
  const map = mapNamed(mapName);
  const rotation = getOrientation(map, side).rotation;
  const geometry = createGeometry(map, side, rotation, { image: null, status: "failed" });
  useAppStore.getState().setViewport(VIEWPORT);
  useAppStore.getState().resetView(rotation);
  const element = document.createElement("div");
  document.body.append(element);
  let current = tool;
  const hit: Rig["hit"] = { current: null };
  const clock = { now: 0 };
  const interaction = createStageInteraction({
    element,
    getTool: () => current,
    getGeometry: () => geometry,
    hitTest: () => hit.current,
    now: () => clock.now,
  });
  return { element, interaction, geometry, setTool: (t) => (current = t), hit, clock };
}

const screenOf = (geometry: BoardGeometry, game: { x: number; y: number }) =>
  localToScreen(useAppStore.getState().view, geometry.gameToStage(game));

let rigs: Rig[] = [];
const make = (...args: Parameters<typeof rig>) => {
  const r = rig(...args);
  rigs.push(r);
  return r;
};

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
  pointerTracker.set(null);
});
afterEach(() => {
  rigs.forEach((r) => {
    r.interaction.dispose();
    r.element.remove();
  });
  rigs = [];
});

describe("pointer events carry game coordinates (Done when)", () => {
  it.each([
    ["Ascent", "attacker"],
    ["Ascent", "defender"],
    ["Bind", "attacker"],
    ["Bind", "defender"],
    ["Icebox", "attacker"],
    ["Icebox", "defender"],
  ] as const)(
    "a press at a callout on %s from the %s side reports that callout's game coordinates",
    (name, side) => {
      const onPointerDown = vi.fn<(e: BoardPointerEvent) => void>();
      const r = make(name, side, { onPointerDown });
      // Zoom and pan a bit first: the conversion must hold for any view, not just the fitted one.
      useAppStore.getState().zoomBy(1.7, { x: 300, y: 200 });
      useAppStore.getState().panBy(-35, 22);
      for (const callout of r.geometry.map.callouts) {
        onPointerDown.mockClear();
        const at = screenOf(r.geometry, callout);
        r.element.dispatchEvent(pointer("pointerdown", { x: at.x, y: at.y }));
        r.element.dispatchEvent(pointer("pointerup", { x: at.x, y: at.y }));
        const event = onPointerDown.mock.calls[0]?.[0];
        expect(event).toBeDefined();
        expect(Math.abs((event?.game.x ?? 0) - callout.x)).toBeLessThan(1);
        expect(Math.abs((event?.game.y ?? 0) - callout.y)).toBeLessThan(1);
        expect(event?.screen).toEqual(at);
      }
    },
  );

  it("also reports hover moves with buttons 0", () => {
    const onPointerMove = vi.fn<(e: BoardPointerEvent) => void>();
    const r = make("Ascent", "attacker", { onPointerMove });
    const callout = r.geometry.map.callouts[3]!;
    const at = screenOf(r.geometry, callout);
    r.element.dispatchEvent(pointer("pointermove", { x: at.x, y: at.y }));
    expect(onPointerMove).toHaveBeenCalledOnce();
    expect(onPointerMove.mock.calls[0]?.[0].buttons).toBe(0);
    expect(onPointerMove.mock.calls[0]?.[0].game.x).toBeCloseTo(callout.x, 2);
    expect(pointerTracker.get()?.game.y).toBeCloseTo(callout.y, 2);
  });

  it("gives tools the scale and a pxToGame helper", () => {
    const onPointerDown = vi.fn<(e: BoardPointerEvent) => void>();
    const r = make("Ascent", "attacker", { onPointerDown });
    r.element.dispatchEvent(pointer("pointerdown", { x: 100, y: 100 }));
    const event = onPointerDown.mock.calls[0]![0];
    expect(event.scale).toBe(useAppStore.getState().view.scale);
    expect(event.pxToGame(10)).toBeGreaterThan(0);
  });
});

describe("the active tool gets the events, nobody else", () => {
  it("forwards down, move, up to the active tool only and switches at once", () => {
    const a = { onPointerDown: vi.fn(), onPointerMove: vi.fn(), onPointerUp: vi.fn() };
    const b = { onPointerDown: vi.fn(), onPointerMove: vi.fn(), onPointerUp: vi.fn() };
    const r = make("Ascent", "attacker", a);
    r.element.dispatchEvent(pointer("pointerdown", { x: 100, y: 100, buttons: 1 }));
    r.element.dispatchEvent(pointer("pointermove", { x: 110, y: 105, buttons: 1 }));
    r.element.dispatchEvent(pointer("pointerup", { x: 110, y: 105 }));
    expect([a.onPointerDown, a.onPointerMove, a.onPointerUp].map((f) => f.mock.calls.length)).toEqual([
      1, 1, 1,
    ]);
    expect([b.onPointerDown, b.onPointerMove, b.onPointerUp].map((f) => f.mock.calls.length)).toEqual([
      0, 0, 0,
    ]);

    r.setTool(b);
    r.element.dispatchEvent(pointer("pointerdown", { x: 100, y: 100, buttons: 1 }));
    r.element.dispatchEvent(pointer("pointerup", { x: 100, y: 100 }));
    expect(a.onPointerDown).toHaveBeenCalledTimes(1);
    expect(b.onPointerDown).toHaveBeenCalledTimes(1);
  });

  it("does not forward a middle-button or space press, or a secondary button", () => {
    const tool = { onPointerDown: vi.fn(), onPointerMove: vi.fn(), onPointerUp: vi.fn() };
    const r = make("Ascent", "attacker", tool);
    r.element.dispatchEvent(pointer("pointerdown", { x: 100, y: 100, button: 1, buttons: 4 }));
    r.element.dispatchEvent(pointer("pointerup", { x: 100, y: 100, button: 1 }));
    r.element.dispatchEvent(pointer("pointerdown", { x: 100, y: 100, button: 2, buttons: 2 }));
    r.element.dispatchEvent(pointer("pointerup", { x: 100, y: 100, button: 2 }));
    r.interaction.setSpaceHeld(true);
    r.element.dispatchEvent(pointer("pointerdown", { x: 100, y: 100, buttons: 1 }));
    r.element.dispatchEvent(pointer("pointerup", { x: 100, y: 100 }));
    expect(tool.onPointerDown).not.toHaveBeenCalled();
    expect(tool.onPointerUp).not.toHaveBeenCalled();
  });

  it("cancels the press when the tool is switched mid-gesture, on the tool that had it", () => {
    const tool = { onPointerDown: vi.fn(), onPointerCancel: vi.fn(), onPointerUp: vi.fn() };
    const r = make("Ascent", "attacker", tool);
    r.element.dispatchEvent(pointer("pointerdown", { x: 100, y: 100, buttons: 1 }));
    r.setTool(undefined);
    r.interaction.cancelGesture();
    expect(tool.onPointerCancel).toHaveBeenCalledOnce();
    r.element.dispatchEvent(pointer("pointerup", { x: 100, y: 100 }));
    expect(tool.onPointerUp).not.toHaveBeenCalled();
  });

  it("forwards a browser pointercancel as onPointerCancel", () => {
    const tool = { onPointerDown: vi.fn(), onPointerCancel: vi.fn(), onPointerUp: vi.fn() };
    const r = make("Ascent", "attacker", tool);
    r.element.dispatchEvent(pointer("pointerdown", { x: 100, y: 100, buttons: 1 }));
    r.element.dispatchEvent(pointer("pointercancel", { x: 100, y: 100 }));
    expect(tool.onPointerCancel).toHaveBeenCalledOnce();
    expect(tool.onPointerUp).not.toHaveBeenCalled();
  });

  it("keeps the item found at press time as the target for the whole press", () => {
    const seen: (string | undefined)[] = [];
    const record = (e: BoardPointerEvent) => seen.push(e.target?.itemId);
    const r = make("Ascent", "attacker", {
      onPointerDown: record,
      onPointerMove: record,
      onPointerUp: record,
    });
    r.hit.current = { itemId: "tok-1", node: {} as never };
    r.element.dispatchEvent(pointer("pointerdown", { x: 100, y: 100, buttons: 1 }));
    r.hit.current = null;
    r.element.dispatchEvent(pointer("pointermove", { x: 120, y: 100, buttons: 1 }));
    r.element.dispatchEvent(pointer("pointerup", { x: 120, y: 100 }));
    expect(seen).toEqual(["tok-1", "tok-1", "tok-1"]);
  });
});

describe("panning is gated by the tool", () => {
  const drag = (r: Rig, init: PointerEventInit = {}) => {
    const before = { ...useAppStore.getState().view.offset };
    r.element.dispatchEvent(pointer("pointerdown", { x: 300, y: 300, buttons: 1, ...init }));
    r.element.dispatchEvent(pointer("pointermove", { x: 340, y: 320, buttons: 1, ...init }));
    r.element.dispatchEvent(pointer("pointerup", { x: 340, y: 320, ...init }));
    const after = useAppStore.getState().view.offset;
    return { dx: after.x - before.x, dy: after.y - before.y };
  };

  it("a plain drag pans with a tool that allows it", () => {
    const r = make("Ascent", "attacker", { allowsPan: true });
    expect(drag(r)).toEqual({ dx: 40, dy: 20 });
    expect(useAppStore.getState().view.fitted).toBe(false);
  });

  it("a plain drag does not pan with a tool that does not allow it", () => {
    const r = make("Ascent", "attacker", { allowsPan: false });
    expect(drag(r)).toEqual({ dx: 0, dy: 0 });
    const none = make("Ascent", "attacker", undefined);
    expect(drag(none)).toEqual({ dx: 0, dy: 0 });
  });

  it("a plain drag that starts on an item does not pan (the tool owns it)", () => {
    const r = make("Ascent", "attacker", { allowsPan: true });
    r.hit.current = { itemId: "tok-1", node: {} as never };
    expect(drag(r)).toEqual({ dx: 0, dy: 0 });
  });

  it("middle-button drag always pans, whatever the tool", () => {
    const r = make("Ascent", "attacker", { allowsPan: false });
    expect(drag(r, { button: 1 })).toEqual({ dx: 40, dy: 20 });
  });

  it("space + drag always pans, whatever the tool, and the tool sees nothing", () => {
    const tool = { allowsPan: false, onPointerDown: vi.fn(), onPointerMove: vi.fn() };
    const r = make("Ascent", "attacker", tool);
    r.interaction.setSpaceHeld(true);
    expect(drag(r)).toEqual({ dx: 40, dy: 20 });
    expect(tool.onPointerDown).not.toHaveBeenCalled();
    r.interaction.setSpaceHeld(false);
    expect(drag(r)).toEqual({ dx: 0, dy: 0 });
  });

  it("sets grab / grabbing / tool cursors", () => {
    const r = make("Ascent", "attacker", { allowsPan: true });
    expect(r.element.style.cursor).toBe("grab");
    r.element.dispatchEvent(pointer("pointerdown", { x: 300, y: 300, buttons: 1 }));
    expect(r.element.style.cursor).toBe("grabbing");
    r.element.dispatchEvent(pointer("pointerup", { x: 300, y: 300 }));
    expect(r.element.style.cursor).toBe("grab");
    r.setTool({ cursor: "crosshair" });
    r.interaction.refreshCursor();
    expect(r.element.style.cursor).toBe("crosshair");
    r.interaction.setSpaceHeld(true);
    expect(r.element.style.cursor).toBe("grab");
  });
});

describe("wheel and touch", () => {
  it("a mouse wheel notch zooms around the cursor and the game point under it stays put", () => {
    const r = make("Ascent", "attacker", { allowsPan: true });
    const cursor = { x: 600, y: 250 };
    const before = r.geometry.stageToGame(
      // The point under the cursor, via the pointer path.
      (() => {
        const onDown = vi.fn<(e: BoardPointerEvent) => void>();
        r.setTool({ onPointerDown: onDown });
        r.element.dispatchEvent(pointer("pointerdown", { x: cursor.x, y: cursor.y, buttons: 1 }));
        r.element.dispatchEvent(pointer("pointerup", { x: cursor.x, y: cursor.y }));
        return onDown.mock.calls[0]![0].stage;
      })(),
    );
    const scaleBefore = useAppStore.getState().view.scale;
    const wheel = new WheelEvent("wheel", {
      deltaY: -100,
      clientX: cursor.x,
      clientY: cursor.y,
      cancelable: true,
    });
    r.element.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    expect(useAppStore.getState().view.scale).toBeGreaterThan(scaleBefore);
    const onDown = vi.fn<(e: BoardPointerEvent) => void>();
    r.setTool({ onPointerDown: onDown });
    r.element.dispatchEvent(pointer("pointerdown", { x: cursor.x, y: cursor.y, buttons: 1 }));
    expect(onDown.mock.calls[0]![0].game.x).toBeCloseTo(before.x, 3);
    expect(onDown.mock.calls[0]![0].game.y).toBeCloseTo(before.y, 3);
  });

  it("a trackpad scroll pans instead of zooming", () => {
    const r = make("Ascent", "attacker");
    const scale = useAppStore.getState().view.scale;
    const before = { ...useAppStore.getState().view.offset };
    r.element.dispatchEvent(new WheelEvent("wheel", { deltaX: 10, deltaY: 20, cancelable: true }));
    expect(useAppStore.getState().view.scale).toBe(scale);
    expect(useAppStore.getState().view.offset).toEqual({ x: before.x - 10, y: before.y - 20 });
  });

  it("a ctrl + wheel pinch zooms", () => {
    const r = make("Ascent", "attacker");
    const scale = useAppStore.getState().view.scale;
    r.element.dispatchEvent(new WheelEvent("wheel", { deltaY: -6, ctrlKey: true, cancelable: true }));
    expect(useAppStore.getState().view.scale).toBeGreaterThan(scale);
    expect(r.element).toBeTruthy();
  });

  it("two touches pinch-zoom and cancel a press the first finger started", () => {
    const tool = { allowsPan: false, onPointerDown: vi.fn(), onPointerCancel: vi.fn(), onPointerUp: vi.fn() };
    const r = make("Ascent", "attacker", tool);
    const scale = useAppStore.getState().view.scale;
    const touch = (type: string, id: number, x: number, y: number) =>
      r.element.dispatchEvent(
        pointer(type, { pointerId: id, pointerType: "touch", isPrimary: id === 1, x, y, buttons: 1 }),
      );
    touch("pointerdown", 1, 400, 300);
    touch("pointerdown", 2, 500, 300);
    expect(tool.onPointerDown).toHaveBeenCalledOnce();
    expect(tool.onPointerCancel).toHaveBeenCalledOnce();
    touch("pointermove", 2, 600, 300);
    expect(useAppStore.getState().view.scale).toBeGreaterThan(scale);
    touch("pointerup", 2, 600, 300);
    touch("pointerup", 1, 400, 300);
    expect(tool.onPointerUp).not.toHaveBeenCalled();
  });
});

describe("board item targets", () => {
  it("findBoardTarget walks up to the nearest node marked with boardItem()", () => {
    const item = {
      getAttr: (k: string) => (k === "boardItemId" ? "tok-7" : undefined),
      getParent: () => null,
    };
    const shape = { getAttr: () => undefined, getParent: () => item };
    expect(boardItem("tok-7")).toEqual({ boardItemId: "tok-7" });
    expect(findBoardTarget(shape as never)).toEqual({ itemId: "tok-7", node: item });
    expect(findBoardTarget({ getAttr: () => undefined, getParent: () => null } as never)).toBeNull();
    expect(findBoardTarget(null)).toBeNull();
  });
});
