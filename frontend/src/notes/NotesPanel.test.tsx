import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { addItems, drawing, items, note, selected, token, undoSteps } from "@/board/drawing/testUtils";
import { useAppStore } from "@/store";
import type { BoardItem } from "@/store/boardEditSlice";
import { NotesPanel } from "./NotesPanel";
import { bindBoard, gappyMatch, pin, resetNotesWorld, SAMPLE } from "./testSupport";

const state = () => useAppStore.getState();
const pinned = <T extends BoardItem>(item: T, value: ReturnType<typeof pin>): T => ({ ...item, pin: value });
const rows = () => screen.queryAllByTestId("notes-row");
const rowText = (row: HTMLElement) => within(row).getAllByRole("button")[0]!.textContent;

beforeEach(() => resetNotesWorld());

describe("the empty state", () => {
  it("says there is nothing yet and how to get something", () => {
    render(<NotesPanel />);
    expect(screen.getByTestId("notes-empty")).toHaveTextContent("No notes yet");
    expect(screen.getByTestId("notes-count")).toHaveTextContent("Nothing yet");
    expect(rows()).toHaveLength(0);
  });

  it("is not shown for a board with only unpinned drawings: they are not notes", () => {
    addItems(drawing("d", "arrow", [1, 1, 5, 5]));
    render(<NotesPanel />);
    expect(screen.getByTestId("notes-empty")).toBeInTheDocument();
  });
});

describe("the two groups", () => {
  beforeEach(() => {
    bindBoard();
    addItems(
      pinned(note("late", 1, 1, "Rotate through B"), pin(2, 70_000)),
      note("free", 1, 1, "Always check the flank"),
      pinned(drawing("arrow", "arrow", [1, 1, 9, 9]), pin(1, 12_000)),
      pinned(token("omen", 5, 5), pin(2, 9000)),
      pinned(note("first", 1, 1, "Smoke on arrival"), pin(1, 4000)),
    );
  });

  it("lists pinned items by round then time, and unpinned notes apart", () => {
    render(<NotesPanel />);
    const pinnedRows = within(screen.getByTestId("notes-pinned")).getAllByTestId("notes-row");
    expect(pinnedRows.map((row) => row.dataset.itemId)).toEqual(["first", "arrow", "omen", "late"]);
    const alwaysRows = within(screen.getByTestId("notes-always")).getAllByTestId("notes-row");
    expect(alwaysRows.map((row) => row.dataset.itemId)).toEqual(["free"]);
    expect(screen.getByTestId("notes-count")).toHaveTextContent("4 pinned, 1 always shown");
  });

  it("describes each row: the note text, a drawing's kind, a token's agent and side, with its moment", () => {
    render(<NotesPanel />);
    const [first, arrow, omen] = within(screen.getByTestId("notes-pinned")).getAllByTestId("notes-row");
    expect(rowText(first!)).toBe("Smoke on arrival");
    expect(first).toHaveTextContent("Round 1 - 0:04");
    expect(first).toHaveTextContent("5 s either side");
    expect(rowText(arrow!)).toBe("Arrow");
    expect(rowText(omen!)).toBe("Jett (attack)");
    expect(omen).toHaveTextContent("Round 2 - 0:09");
    expect(within(screen.getByTestId("notes-always")).getByTestId("notes-row")).toHaveTextContent(
      "Always shown",
    );
  });

  it("names an ability token by agent and ability", () => {
    addItems({
      ...token("dark", 1, 1),
      token_type: "ability",
      agent: { id: null, name: "Omen" },
      ability: { slot: "Ability2", name: "Dark Cover" },
      pin: pin(1, 0),
    });
    render(<NotesPanel />);
    expect(screen.getByText("Omen Dark Cover")).toBeInTheDocument();
  });

  it("clicking a pinned row jumps to its moment, paused, and selects the item", async () => {
    render(<NotesPanel />);
    await userEvent.click(within(screen.getByTestId("notes-pinned")).getByText("Rotate through B"));
    expect(state()).toMatchObject({ roundIndex: 1, tMs: 70_000, playing: false });
    expect(selected()).toEqual(["late"]);
  });

  it("the jump button does the same", async () => {
    render(<NotesPanel />);
    const row = within(screen.getByTestId("notes-pinned")).getAllByTestId("notes-row")[1]!; // the arrow, round 1
    state().seek(2, 0);
    await userEvent.click(within(row).getByTestId("notes-jump"));
    expect(state()).toMatchObject({ roundIndex: 0, tMs: 12_000 });
    expect(selected()).toEqual(["arrow"]);
  });

  it("seeks to the round INDEX of a round NUMBER", async () => {
    const match = gappyMatch(); // round numbers 5 and 9
    resetNotesWorld(match);
    bindBoard(match);
    addItems(pinned(note("nine", 1, 1, "Round nine"), pin(9, 3000)));
    render(<NotesPanel />);
    await userEvent.click(screen.getByTestId("notes-jump"));
    expect(state().roundIndex).toBe(1);
    expect(state().tMs).toBe(3000);
  });

  it("disables the jump for a round the match does not have, and says why", () => {
    addItems(pinned(note("gone", 1, 1, "Overtime"), pin(30, 0)));
    render(<NotesPanel />);
    const row = rows().find((r) => r.dataset.itemId === "gone")!;
    const jump = within(row).getByTestId("notes-jump");
    expect(jump).toBeDisabled();
    expect(jump).toHaveAttribute("title", "Round 30 is not in the loaded match.");
  });

  it("clicking an unpinned note selects it and leaves playback alone", async () => {
    render(<NotesPanel />);
    state().seek(1, 5000);
    await userEvent.click(within(screen.getByTestId("notes-always")).getByText("Always check the flank"));
    expect(selected()).toEqual(["free"]);
    expect(state()).toMatchObject({ roundIndex: 1, tMs: 5000 });
  });

  it("marks the row of the selected item", () => {
    render(<NotesPanel />);
    act(() => state().setSelectedItems(["free"]));
    expect(rows().find((row) => row.dataset.itemId === "free")).toHaveAttribute("data-selected", "true");
  });
});

describe("editing and deleting from the panel", () => {
  beforeEach(() => {
    bindBoard();
    addItems(pinned(note("n", 1, 1, "Old text"), pin(1, 4000)), note("free", 1, 1, "Free"));
  });

  it("edits a note in place: one undo step, Escape saves (like the canvas editor)", async () => {
    render(<NotesPanel />);
    await userEvent.click(within(rows()[0]!).getByTestId("notes-edit"));
    const field = screen.getByTestId("notes-field");
    await userEvent.clear(field);
    await userEvent.type(field, "New text{Escape}");
    expect(screen.queryByTestId("notes-field")).toBeNull();
    expect(items().find((item) => item.id === "n")).toMatchObject({ text: "New text", pin: pin(1, 4000) });
    expect(undoSteps()).toBe(1);
    act(() => state().undoBoard());
    expect(items().find((item) => item.id === "n")).toMatchObject({ text: "Old text" });
  });

  it("saves when the field loses focus, and Ctrl+Enter saves too", async () => {
    render(<NotesPanel />);
    await userEvent.dblClick(screen.getByText("Free"));
    await userEvent.type(screen.getByTestId("notes-field"), "!");
    await userEvent.tab();
    expect(items().find((item) => item.id === "free")).toMatchObject({ text: "Free!" });
    await userEvent.click(within(rows()[0]!).getByTestId("notes-edit"));
    await userEvent.type(screen.getByTestId("notes-field"), "?{Control>}{Enter}{/Control}");
    expect(items().find((item) => item.id === "n")).toMatchObject({ text: "Old text?" });
  });

  it("an unchanged note adds no undo step, and Enter is a new line", async () => {
    render(<NotesPanel />);
    await userEvent.click(within(rows()[0]!).getByTestId("notes-edit"));
    await userEvent.type(screen.getByTestId("notes-field"), "{Escape}");
    expect(undoSteps()).toBe(0);
    await userEvent.click(within(rows()[0]!).getByTestId("notes-edit"));
    await userEvent.type(screen.getByTestId("notes-field"), "{Enter}line two{Escape}");
    expect(items().find((item) => item.id === "n")).toMatchObject({ text: "Old text\nline two" });
  });

  it("emptying a note deletes it", async () => {
    render(<NotesPanel />);
    await userEvent.click(within(rows()[0]!).getByTestId("notes-edit"));
    await userEvent.clear(screen.getByTestId("notes-field"));
    await userEvent.tab();
    expect(items().map((item) => item.id)).toEqual(["free"]);
    expect(undoSteps()).toBe(1);
  });

  it("deletes a row's item, as one undo step", async () => {
    render(<NotesPanel />);
    await userEvent.click(within(rows()[0]!).getByTestId("notes-delete"));
    expect(items().map((item) => item.id)).toEqual(["free"]);
    expect(undoSteps()).toBe(1);
  });
});

describe("when the match is not loaded", () => {
  beforeEach(() => {
    bindBoard();
    addItems(pinned(note("n", 1, 1, "Pinned note"), pin(2, 27_000)), note("free", 1, 1, "Free note"));
  });

  it("shows a banner naming the expected match and its source, lists the items and disables the jumps", async () => {
    act(() => state().clearMatch());
    render(<NotesPanel />);
    const banner = screen.getByTestId("match-banner");
    expect(banner).toHaveTextContent("Match not loaded");
    expect(banner).toHaveTextContent("match synthetic-ascent-001 (synthetic)");
    const row = within(screen.getByTestId("notes-pinned")).getByTestId("notes-row");
    expect(row).toHaveTextContent("Pinned note");
    expect(row).toHaveTextContent("Round 2 - 0:27");
    const jump = within(row).getByTestId("notes-jump");
    expect(jump).toBeDisabled();
    expect(jump).toHaveAttribute("title", expect.stringContaining("Match not loaded"));
    // The pinned note can still be read, edited and deleted; the always-shown one works as usual.
    await userEvent.click(within(screen.getByTestId("notes-always")).getByText("Free note"));
    expect(selected()).toEqual(["free"]);
    await userEvent.click(within(row).getByText("Pinned note"));
    expect(selected()).toEqual(["free"]); // a hidden item is not selected
  });

  it("names the other match when a different one is loaded", () => {
    act(() => state().setMatch(gappyMatch()));
    render(<NotesPanel />);
    const banner = screen.getByTestId("match-banner");
    expect(banner).toHaveTextContent("match synthetic-ascent-001 (synthetic)");
    expect(banner).toHaveTextContent("match gappy-match is loaded");
    expect(within(screen.getByTestId("notes-pinned")).getByTestId("notes-jump")).toBeDisabled();
  });

  it("has no banner when the right match is loaded, or when nothing is pinned", () => {
    render(<NotesPanel />);
    expect(screen.queryByTestId("match-banner")).toBeNull();
    act(() => {
      state().clearMatch();
      state().editBoardItems((current) => current.map((item) => ({ ...item, pin: null })));
    });
    expect(screen.queryByTestId("match-banner")).toBeNull();
  });

  it("a board that names no match says so", () => {
    act(() => state().setBoardMatchRef(null));
    render(<NotesPanel />);
    expect(screen.getByTestId("match-banner")).toHaveTextContent("Match not named");
  });

  it("the match loads later: the banner goes and the jumps work", async () => {
    act(() => state().clearMatch());
    render(<NotesPanel />);
    expect(screen.getByTestId("match-banner")).toBeInTheDocument();
    act(() => state().setMatch(SAMPLE));
    expect(screen.queryByTestId("match-banner")).toBeNull();
    await userEvent.click(screen.getByTestId("notes-jump"));
    expect(state()).toMatchObject({ roundIndex: 1, tMs: 27_000 });
  });
});

describe("copying a moment from the panel", () => {
  it("copies the players on screen and reports it in the panel", async () => {
    state().seek(1, 30_000, { play: false });
    render(<NotesPanel />);
    await userEvent.click(screen.getByTestId("copy-moment"));
    expect(items()).toHaveLength(10);
    expect(screen.getByTestId("copy-report")).toHaveTextContent(
      "Copied 10 player positions from round 2, 0:30.",
    );
  });

  it("asks where to put them when the board already has items", async () => {
    addItems(note("mine", 1, 1));
    render(<NotesPanel />);
    await userEvent.click(screen.getByTestId("copy-moment"));
    expect(items()).toHaveLength(1);
    await userEvent.click(screen.getByTestId("copy-moment-here"));
    expect(items()).toHaveLength(11);
  });

  it("is disabled, with the reason, until a match is loaded", () => {
    act(() => state().clearMatch());
    render(<NotesPanel />);
    expect(screen.getByTestId("copy-moment")).toBeDisabled();
    expect(screen.getByTestId("copy-moment")).toHaveAttribute(
      "title",
      expect.stringContaining("Load a match"),
    );
  });
});
