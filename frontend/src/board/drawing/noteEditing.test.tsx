import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { useAppStore } from "@/store";
import { useDrawingStore } from "./drawingStore";
import { NoteEditor } from "./NoteEditor";
import { commitNoteEditor, setNoteEditorText, startEditingNote, startNewNote } from "./noteEditing";
import noteTool from "./note.tool";
import {
  addItems,
  expectValidBoard,
  items,
  note,
  notes,
  pointerAt,
  resetBoard,
  screenOf,
  targetOf,
  undoSteps,
} from "./testUtils";

beforeEach(() => resetBoard(0));
const editor = () => useDrawingStore.getState().noteEditor;

describe("note editing", () => {
  it("typing then committing adds a schema-valid note, as one undo step", () => {
    startNewNote({ x: 5000.04, y: -5000 });
    expect(editor()).toMatchObject({ isNew: true, text: "", x: 5000 });
    // Not on the board until it is committed.
    expect(items()).toHaveLength(0);
    setNoteEditorText("Smoke\nhere  ");
    commitNoteEditor();
    expect(editor()).toBeNull();
    expect(notes()).toHaveLength(1);
    expect(notes()[0]).toMatchObject({
      kind: "note",
      text: "Smoke\nhere",
      x: 5000,
      y: -5000,
      color: "#FF4655",
      pin: null,
    });
    expectValidBoard();
    expect(undoSteps()).toBe(1);
    useAppStore.getState().undoBoard();
    expect(notes()).toHaveLength(0);
  });

  it("an empty or blank new note is never created", () => {
    startNewNote({ x: 1, y: 1 });
    commitNoteEditor();
    startNewNote({ x: 1, y: 1 });
    setNoteEditorText("  \n ");
    commitNoteEditor();
    expect(items()).toHaveLength(0);
    expect(undoSteps()).toBe(0);
  });

  it("uses the colour chosen in the style bar", () => {
    useDrawingStore.getState().setColor("#3DDC84");
    startNewNote({ x: 1, y: 1 });
    setNoteEditorText("x");
    commitNoteEditor();
    expect(notes()[0]!.color).toBe("#3DDC84");
  });

  it("editing an existing note changes its text in one undo step, keeping its place and pin", () => {
    const pinned = { ...note("n", 5000, -5000, "Old"), pin: { round: 1, t_ms: 100, window_ms: 50 } };
    addItems(pinned);
    expect(startEditingNote("n")).toBe(true);
    expect(editor()).toMatchObject({ id: "n", isNew: false, text: "Old", original: "Old" });
    setNoteEditorText("New text");
    commitNoteEditor();
    expect(notes()[0]).toEqual({ ...pinned, text: "New text" });
    expect(undoSteps()).toBe(1);
    useAppStore.getState().undoBoard();
    expect(notes()[0]!.text).toBe("Old");
  });

  it("emptying an existing note deletes it, as one undo step", () => {
    addItems(note("n", 5000, -5000, "Old"));
    startEditingNote("n");
    setNoteEditorText("");
    commitNoteEditor();
    expect(notes()).toHaveLength(0);
    expect(undoSteps()).toBe(1);
    useAppStore.getState().undoBoard();
    expect(notes()).toHaveLength(1);
  });

  it("committing unchanged text records nothing", () => {
    addItems(note("n", 5000, -5000, "Old"));
    startEditingNote("n");
    commitNoteEditor();
    expect(undoSteps()).toBe(0);
  });

  it("cannot edit a note that does not exist", () => {
    expect(startEditingNote("ghost")).toBe(false);
    expect(editor()).toBeNull();
  });

  it("opening another editor commits the one that is open", () => {
    startNewNote({ x: 1, y: 1 });
    setNoteEditorText("first");
    startNewNote({ x: 2, y: 2 });
    expect(notes().map((n) => n.text)).toEqual(["first"]);
    expect(editor()?.text).toBe("");
  });
});

describe("the note tool", () => {
  it("a click opens an editor at the click; a click on an existing note edits it instead", () => {
    addItems(note("n", 5000, -5000, "Old"));
    const empty = { x: 700, y: 500 };
    noteTool.onPointerDown?.(pointerAt(empty));
    noteTool.onPointerUp?.(pointerAt(empty, { buttons: 0 }));
    expect(editor()).toMatchObject({ isNew: true });
    commitNoteEditor();

    const on = screenOf({ x: 5000, y: -5000 });
    noteTool.onPointerDown?.(pointerAt(on, { target: targetOf("n") }));
    noteTool.onPointerUp?.(pointerAt(on, { buttons: 0, target: targetOf("n") }));
    expect(editor()).toMatchObject({ id: "n", isNew: false });
  });

  it("a drag places nothing", () => {
    noteTool.onPointerDown?.(pointerAt({ x: 300, y: 300 }));
    noteTool.onPointerUp?.(pointerAt({ x: 380, y: 320 }, { buttons: 0 }));
    expect(editor()).toBeNull();
  });

  it("has the N shortcut and a text cursor", () => {
    expect(noteTool.shortcut).toBe("n");
    expect(noteTool.cursor).toBe("text");
  });
});

describe("the editor field", () => {
  it("appears focused on the note, Enter adds a line, Escape commits", async () => {
    const user = userEvent.setup();
    render(<NoteEditor />);
    expect(screen.queryByTestId("note-editor")).toBeNull();
    act(() => startNewNote({ x: 5000, y: -5000 }));
    const field = screen.getByTestId("note-editor");
    expect(field).toHaveFocus();
    await user.keyboard("Peek{Enter}wide");
    expect(field).toHaveValue("Peek\nwide");
    await user.keyboard("{Escape}");
    expect(screen.queryByTestId("note-editor")).toBeNull();
    expect(notes().map((n) => n.text)).toEqual(["Peek\nwide"]);
  });

  it("sits where the label is, and commits when the user clicks anywhere else", async () => {
    const user = userEvent.setup();
    render(<NoteEditor />);
    act(() => startNewNote({ x: 5000, y: -5000 }));
    const field = screen.getByTestId("note-editor");
    const at = screenOf({ x: 5000, y: -5000 });
    expect(field).toHaveStyle({ left: `${at.x}px`, top: `${at.y}px` });
    await user.keyboard("Rotate B");
    await user.pointer({ keys: "[MouseLeft]", target: document.body });
    expect(screen.queryByTestId("note-editor")).toBeNull();
    expect(notes()).toHaveLength(1);
  });

  it("Ctrl+Enter commits, and an emptied existing note is deleted", async () => {
    const user = userEvent.setup();
    addItems(note("n", 5000, -5000, "Gone"));
    render(<NoteEditor />);
    act(() => {
      startEditingNote("n");
    });
    await user.clear(screen.getByTestId("note-editor"));
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(notes()).toHaveLength(0);
  });
});
