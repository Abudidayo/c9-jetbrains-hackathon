import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Rect } from "react-konva";
import { useAppStore } from "@/store";
import type { ToolDefinition } from "@/shell/ToolRail/toolRegistry";
import { useBoardGeometry, useBoardView, type BoardView } from "./boardView";
import { BoardStage } from "./BoardStage";
import { exportViewAsDataUrl, getStageForExport } from "./exportStage";
import { BOARD_LAYER_ATTR, LAYER_ORDER, type BoardLayerDefinition } from "./layerTypes";

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
});

const stub = (id: string, order: number): BoardLayerDefinition => ({
  id,
  order,
  Component: () => <Rect width={5} height={5} />,
});

describe("BoardStage", () => {
  it("fills the given size, fits the map and shows the zoom at 100 %", () => {
    render(<BoardStage width={900} height={500} />);
    expect(useAppStore.getState().view.viewport).toEqual({ width: 900, height: 500 });
    expect(useAppStore.getState().view.fitted).toBe(true);
    expect(screen.getByTestId("zoom-readout")).toHaveTextContent("100%");
    expect(screen.getByTestId("board-stage").querySelector("canvas")).toBeTruthy();
  });

  it("renders each layer in its own Konva layer, in the order given (the registry sorts by `order`)", () => {
    const layers = [
      stub("notes", LAYER_ORDER.notes),
      stub("tokens", LAYER_ORDER.tokens),
      stub("map", LAYER_ORDER.map),
    ];
    // Layers are given sorted by the registry; the stage draws them in the order it is given.
    render(<BoardStage width={900} height={500} layers={[...layers].sort((a, b) => a.order - b.order)} />);
    const konvaLayers = getStageForExport()!.getLayers();
    expect(konvaLayers.map((l) => String(l.getAttr(BOARD_LAYER_ATTR)))).toEqual(["map", "tokens", "notes"]);
  });

  it("draws the real registry by default: the map and the callouts come first, other tickets' layers follow", () => {
    render(<BoardStage width={900} height={500} />);
    // Tickets add their own layers (tokens, drawings, ...): the map and the callouts stay at the bottom, in order.
    expect(
      getStageForExport()!
        .getLayers()
        .map((l) => String(l.getAttr(BOARD_LAYER_ATTR)))
        .slice(0, 2),
    ).toEqual(["map", "callouts"]);
  });

  it("carries the view on every layer and follows store updates without re-rendering React", () => {
    let renders = 0;
    const Probe = () => {
      renders++;
      useBoardGeometry();
      return <Rect width={5} height={5} />;
    };
    render(<BoardStage width={900} height={500} layers={[{ id: "probe", order: 1, Component: Probe }]} />);
    const layer = getStageForExport()!.getLayers()[0]!;
    const rendersBefore = renders;
    act(() => useAppStore.getState().zoomBy(2, { x: 450, y: 250 }));
    expect(layer.scaleX()).toBe(useAppStore.getState().view.scale);
    expect(layer.x()).toBe(useAppStore.getState().view.offset.x);
    expect(layer.rotation()).toBe(useAppStore.getState().view.rotation);
    expect(layer.offsetX()).toBe(512);
    // A layer that only needs geometry does not re-render on zoom.
    expect(renders).toBe(rendersBefore);
  });

  it("gives layers the map, rotation and conversions through the hooks", () => {
    let view: BoardView | undefined;
    const Probe = () => {
      view = useBoardView();
      return null;
    };
    render(<BoardStage width={900} height={500} layers={[{ id: "probe", order: 1, Component: Probe }]} />);
    expect(view?.map.name).toBe("Ascent");
    expect(view?.rotation).toBe(90);
    expect(view?.uprightRotation).toBe(-90);
    const scaleBefore = view!.scale;
    act(() => useAppStore.getState().zoomBy(2));
    expect(view?.scale).toBeCloseTo(scaleBefore * 2, 10);
  });

  it("follows the board's map and side: Icebox from the defence side turns the view", () => {
    render(<BoardStage width={900} height={500} layers={[]} />);
    act(() =>
      useAppStore.getState().setBoardMap({ id: "e2ad5c54-4114-a870-9641-8ea21279579a", name: "Icebox" }),
    );
    expect(useAppStore.getState().view.rotation).toBe(270);
    act(() => useAppStore.getState().setBoardOrientation("defense"));
    expect(useAppStore.getState().view.rotation).toBe(90);
  });

  it("refits on a map change", () => {
    render(<BoardStage width={900} height={500} layers={[]} />);
    act(() => useAppStore.getState().zoomBy(3));
    act(() =>
      useAppStore.getState().setBoardMap({ id: "2c9d57ec-4431-9c5e-2939-8f9ef6dd5cba", name: "Bind" }),
    );
    expect(useAppStore.getState().view.fitted).toBe(true);
  });

  it("isolates a layer that throws", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const Broken = () => {
      throw new Error("boom");
    };
    render(
      <BoardStage
        width={900}
        height={500}
        layers={[{ id: "broken", order: 1, Component: Broken }, stub("ok", 2)]}
      />,
    );
    expect(getStageForExport()!.getLayers()).toHaveLength(2);
    error.mockRestore();
  });

  it("shows an empty state for a map this build does not know", () => {
    render(<BoardStage width={900} height={500} layers={[]} />);
    act(() => useAppStore.getState().setBoardMap({ id: "nope", name: "Nowhere" }));
    expect(screen.getByText("Unknown map")).toBeInTheDocument();
  });

  it("zooms with + - and fits with 0, but not while typing", async () => {
    const user = userEvent.setup();
    render(
      <>
        <input aria-label="field" />
        <BoardStage width={900} height={500} layers={[]} />
      </>,
    );
    await user.keyboard("+");
    expect(screen.getByTestId("zoom-readout")).toHaveTextContent("125%");
    await user.keyboard("-");
    expect(screen.getByTestId("zoom-readout")).toHaveTextContent("100%");
    await user.keyboard("{+}{+}");
    await user.keyboard("0");
    expect(screen.getByTestId("zoom-readout")).toHaveTextContent("100%");
    await user.click(screen.getByLabelText("field"));
    await user.keyboard("+");
    expect(screen.getByTestId("zoom-readout")).toHaveTextContent("100%");
  });

  it("has zoom buttons, a reset and a callouts toggle", async () => {
    const user = userEvent.setup();
    render(<BoardStage width={900} height={500} layers={[]} />);
    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByTestId("zoom-readout")).toHaveTextContent("125%");
    await user.click(screen.getByRole("button", { name: "Zoom out" }));
    await user.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(screen.getByTestId("zoom-readout")).toHaveTextContent("80%");
    await user.click(screen.getByRole("button", { name: "Reset view" }));
    expect(screen.getByTestId("zoom-readout")).toHaveTextContent("100%");
    const callouts = screen.getByRole("button", { name: "Callouts" });
    expect(callouts).toHaveAttribute("aria-pressed", "true");
    await user.click(callouts);
    expect(useAppStore.getState().showCallouts).toBe(false);
  });

  it("shows a loading state until the map image arrives", () => {
    render(<BoardStage width={900} height={500} layers={[]} />);
    expect(screen.getByTestId("map-loading")).toBeInTheDocument();
  });

  it("registers the Konva stage for export and gives a data URL of the current view", () => {
    const { unmount } = render(<BoardStage width={900} height={500} layers={[stub("a", 1), stub("b", 2)]} />);
    expect(getStageForExport()).not.toBeNull();
    expect(exportViewAsDataUrl({ pixelRatio: 1 })).toMatch(/^data:image\/png/);
    const stage = getStageForExport()!;
    exportViewAsDataUrl({ hideLayers: ["b"] });
    expect(stage.getLayers().every((l) => l.visible())).toBe(true);
    unmount();
    expect(getStageForExport()).toBeNull();
    expect(exportViewAsDataUrl()).toBeNull();
  });

  it("sends pointer input to the active tool only, and switching tools switches the receiver", () => {
    const down = { a: vi.fn(), b: vi.fn() };
    const tools: ToolDefinition[] = [
      { id: "select", label: "A", icon: null, allowsPan: true, onPointerDown: down.a },
      { id: "draw", label: "B", icon: null, onPointerDown: down.b },
    ];
    render(<BoardStage width={900} height={500} layers={[]} tools={tools} />);
    const container = getStageForExport()!.container();
    const press = () => {
      container.dispatchEvent(
        new PointerEvent("pointerdown", {
          clientX: 100,
          clientY: 100,
          pointerId: 1,
          isPrimary: true,
          bubbles: true,
        }),
      );
      container.dispatchEvent(
        new PointerEvent("pointerup", {
          clientX: 100,
          clientY: 100,
          pointerId: 1,
          isPrimary: true,
          bubbles: true,
        }),
      );
    };
    press();
    expect(down.a).toHaveBeenCalledTimes(1);
    act(() => useAppStore.getState().setActiveTool("draw"));
    press();
    expect(down.a).toHaveBeenCalledTimes(1);
    expect(down.b).toHaveBeenCalledTimes(1);
    // No tool selected falls back to the default Select / pan tool.
    act(() => useAppStore.getState().setActiveTool(null));
    press();
    expect(down.a).toHaveBeenCalledTimes(2);
  });
});
