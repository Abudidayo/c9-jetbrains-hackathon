import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { useAppStore } from "@/store";
import { PALETTE, STROKE_WIDTHS, useDrawingStore } from "./drawingStore";
import { StyleBar } from "./StyleBar";
import { addItems, drawing, drawings, items, note, resetBoard, token, undoSteps } from "./testUtils";

beforeEach(() => resetBoard(0));

describe("the style bar", () => {
  it("offers a fixed palette of eight colours, white and black among them, and three widths", () => {
    render(<StyleBar />);
    expect(PALETTE).toHaveLength(8);
    const colours = screen.getAllByRole("radio").slice(0, 8);
    expect(colours.map((c) => c.getAttribute("aria-label"))).toEqual(PALETTE.map((p) => p.name));
    expect(PALETTE.map((p) => p.name)).toEqual(expect.arrayContaining(["White", "Black"]));
    expect(STROKE_WIDTHS).toHaveLength(3);
    expect(screen.getByRole("radio", { name: "Red" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: "Medium stroke" })).toHaveAttribute("aria-checked", "true");
  });

  it("with nothing selected, choosing sets the style of the next drawing and touches no item", async () => {
    const user = userEvent.setup();
    addItems(drawing("d", "line", [0, 0, 5, 5]));
    render(<StyleBar />);
    await user.click(screen.getByRole("radio", { name: "Cyan" }));
    await user.click(screen.getByRole("radio", { name: "Thick stroke" }));
    expect(useDrawingStore.getState()).toMatchObject({ color: "#2EC5FF", width: 9 });
    expect(drawings()[0]).toMatchObject({ color: "#FF4655", width: 5 });
    expect(undoSteps()).toBe(0);
    expect(screen.getByRole("radio", { name: "Cyan" })).toHaveAttribute("aria-checked", "true");
  });

  it("with items selected, choosing restyles them in one undo step and leaves the next style alone", async () => {
    const user = userEvent.setup();
    addItems(drawing("d", "line", [0, 0, 5, 5]), note("n", 1, 1), token("t", 2, 2));
    act(() => useAppStore.getState().setSelectedItems(["d", "n"]));
    render(<StyleBar />);
    // The colours differ (the note is white), so none is shown as chosen; the one drawing's width is.
    expect(
      screen.getAllByRole("radio", { checked: true }).map((radio) => radio.getAttribute("aria-label")),
    ).toEqual(["Medium stroke"]);
    await user.click(screen.getByRole("radio", { name: "Green" }));
    expect(drawings()[0]!.color).toBe("#3DDC84");
    expect(items()[1]).toMatchObject({ color: "#3DDC84" });
    expect(undoSteps()).toBe(1);
    expect(useDrawingStore.getState().color).toBe("#FF4655");
    expect(screen.getByRole("radio", { name: "Green" })).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByRole("radio", { name: "Thin stroke" }));
    expect(drawings()[0]!.width).toBe(3);
    expect(undoSteps()).toBe(2);
    expect(screen.getByRole("radio", { name: "Thin stroke" })).toHaveAttribute("aria-checked", "true");
  });

  it("a token alone selected is not restyled: the choice is for the next drawing", async () => {
    const user = userEvent.setup();
    addItems(token("t", 2, 2));
    act(() => useAppStore.getState().setSelectedItems(["t"]));
    render(<StyleBar />);
    await user.click(screen.getByRole("radio", { name: "Magenta" }));
    expect(useDrawingStore.getState().color).toBe("#E056FD");
    expect(undoSteps()).toBe(0);
  });

  it("undo and redo buttons follow the history and work on mixed items", async () => {
    const user = userEvent.setup();
    render(<StyleBar />);
    const undo = screen.getByRole("button", { name: "Undo" });
    const redo = screen.getByRole("button", { name: "Redo" });
    expect(undo).toBeDisabled();
    expect(redo).toBeDisabled();
    expect(undo).toHaveAttribute("title", expect.stringMatching(/^Undo \(.*Z\)$/));
    expect(redo).toHaveAttribute("title", expect.stringMatching(/^Redo \(.*Z\)$/));
    act(() => {
      useAppStore.getState().addBoardItems([token("t", 1, 1)]);
      useAppStore.getState().addBoardItems([note("n", 2, 2)]);
      useAppStore.getState().addBoardItems([drawing("d", "line", [0, 0, 5, 5])]);
    });
    expect(undo).toBeEnabled();
    await user.click(undo);
    await user.click(undo);
    expect(items().map((item) => item.kind)).toEqual(["token"]);
    expect(redo).toBeEnabled();
    await user.click(redo);
    expect(items().map((item) => item.kind)).toEqual(["token", "note"]);
    await user.click(undo);
    await user.click(undo);
    expect(undo).toBeDisabled();
    expect(items()).toHaveLength(0);
  });

  it("is disabled while a gesture is running (undo would be refused)", () => {
    render(<StyleBar />);
    act(() => {
      useAppStore.getState().addBoardItems([token("t", 1, 1)]);
      useAppStore.getState().beginBoardGesture();
    });
    expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
  });
});
