import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "@/store";
import { BoardMenu } from "./BoardMenu";
import { createMemoryBoardStorage, createSafeBoardStorage, type SafeBoardStorage } from "./boardStorage";
import { createBoardPersistence, setBoardPersistence } from "./persistence";
import { usePersistenceStore } from "./persistenceStore";
import { makeBoard, sampleBoard } from "./testSupport";

type User = ReturnType<typeof userEvent.setup>;

let storage: SafeBoardStorage;
let stop: () => void;

const board = () => useAppStore.getState().board!;
const trigger = () => screen.getByRole("button", { name: "Board" });
const openMenu = async (user: User) => {
  await user.click(trigger());
  return screen.getByRole("menu", { name: "Board" });
};
const choose = async (user: User, name: RegExp | string) => {
  const menu = await openMenu(user);
  await user.click(within(menu).getByRole("menuitem", { name }));
};
const loadSample = () =>
  act(() => {
    useAppStore.getState().replaceBoard(sampleBoard());
  });

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
  usePersistenceStore.setState(usePersistenceStore.getInitialState(), true);
  storage = createSafeBoardStorage(createMemoryBoardStorage(), createMemoryBoardStorage());
  const persistence = createBoardPersistence({ storage });
  setBoardPersistence(persistence);
  stop = persistence.start();
});

afterEach(() => {
  stop();
  setBoardPersistence(null);
  vi.unstubAllGlobals();
});

describe("the name", () => {
  it("shows the board name, truncated by CSS with the full name as a tooltip", () => {
    render(<BoardMenu />);
    const name = screen.getByTestId("board-name");
    expect(name).toHaveTextContent("Untitled board");
    expect(name).toHaveAttribute("title", "Untitled board");
  });

  it("renames on Enter and returns focus to the name", async () => {
    const user = userEvent.setup();
    render(<BoardMenu />);
    await user.click(screen.getByTestId("board-name"));
    const input = screen.getByRole("textbox", { name: "Board name" });
    expect(input).toHaveFocus();
    await user.clear(input);
    await user.type(input, "A execute{Enter}");
    expect(board().name).toBe("A execute");
    expect(screen.queryByRole("textbox")).toBeNull();
    await waitFor(() => expect(screen.getByTestId("board-name")).toHaveFocus());
  });

  it("cancels on Escape", async () => {
    const user = userEvent.setup();
    render(<BoardMenu />);
    await user.click(screen.getByTestId("board-name"));
    await user.type(screen.getByRole("textbox"), "ignored{Escape}");
    expect(board().name).toBe("Untitled board");
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("keeps the old name when emptied, and commits on blur", async () => {
    const user = userEvent.setup();
    render(<BoardMenu />);
    await user.click(screen.getByTestId("board-name"));
    await user.clear(screen.getByRole("textbox"));
    await user.keyboard("{Enter}");
    expect(board().name).toBe("Untitled board");

    await user.click(screen.getByTestId("board-name"));
    await user.clear(screen.getByRole("textbox"));
    await user.type(screen.getByRole("textbox"), "Blurred");
    await user.tab();
    expect(board().name).toBe("Blurred");
  });

  it("limits the name to 200 characters", async () => {
    const user = userEvent.setup();
    render(<BoardMenu />);
    await user.click(screen.getByTestId("board-name"));
    expect(screen.getByRole("textbox")).toHaveAttribute("maxlength", "200");
  });
});

describe("the save status", () => {
  it("renders every status in one box and marks only the current one", () => {
    render(<BoardMenu />);
    const status = screen.getByTestId("save-status");
    const active = () =>
      Array.from(status.querySelectorAll('[data-active="true"]')).map((node) => node.textContent);
    expect(active()).toEqual(["No changes yet"]);
    act(() => usePersistenceStore.getState().setSaveStatus("saving"));
    expect(active()).toEqual(["Saving..."]);
    act(() => usePersistenceStore.getState().setSaveStatus("saved"));
    expect(active()).toEqual(["Saved"]);
    act(() =>
      usePersistenceStore.getState().setNotSaved({ code: "unavailable", message: "Storage is blocked." }),
    );
    expect(active()).toEqual(["Not saved in this browser"]);
    expect(status).toHaveAttribute("title", "Storage is blocked.");
    // The box is sized by the longest text because every text is present.
    expect(status.textContent).toContain("Saving...");
  });
});

describe("the menu", () => {
  it("lists the commands and opens and closes with the keyboard, returning focus to the button", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("ClipboardItem", undefined);
    render(<BoardMenu />);
    trigger().focus();
    await user.keyboard("{ArrowDown}");
    const menu = screen.getByRole("menu", { name: "Board" });
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual([
      "New board",
      "Open board...",
      "Duplicate",
      "Delete board...",
      "Import file...",
      "Export file",
      "Export image",
    ]);
    expect(within(menu).getByRole("menuitem", { name: "New board" })).toHaveFocus();
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(within(menu).getByRole("menuitem", { name: "Duplicate" })).toHaveFocus();
    await user.keyboard("{End}");
    expect(within(menu).getByRole("menuitem", { name: "Export image" })).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(within(menu).getByRole("menuitem", { name: "New board" })).toHaveFocus(); // wraps
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(trigger()).toHaveFocus();
    expect(trigger()).toHaveAttribute("aria-expanded", "false");
  });

  it("offers Copy image only when the browser can copy images", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("ClipboardItem", class {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write: vi.fn() } });
    render(<BoardMenu />);
    const menu = await openMenu(user);
    expect(within(menu).getByRole("menuitem", { name: "Copy image" })).toBeInTheDocument();
    Reflect.deleteProperty(navigator, "clipboard");
  });

  it("closes when clicking elsewhere", async () => {
    const user = userEvent.setup();
    render(
      <>
        <BoardMenu />
        <p>elsewhere</p>
      </>,
    );
    await openMenu(user);
    await user.click(screen.getByText("elsewhere"));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("New board replaces the board and keeps the old one", async () => {
    const user = userEvent.setup();
    render(<BoardMenu />);
    loadSample();
    await choose(user, "New board");
    expect(board().name).toBe("Untitled board");
    expect(storage.list().map((b) => b.id)).toContain("board-sample-001");
  });

  it("Duplicate opens a copy", async () => {
    const user = userEvent.setup();
    render(<BoardMenu />);
    loadSample();
    await choose(user, "Duplicate");
    expect(board().name).toBe("Sample: A execute notes copy");
    expect(screen.getByTestId("board-name")).toHaveTextContent("Sample: A execute notes copy");
  });
});

describe("Open board", () => {
  it("shows an empty state", async () => {
    const user = userEvent.setup();
    render(<BoardMenu />);
    await choose(user, /Open board/);
    const dialog = screen.getByRole("dialog", { name: "Open a board" });
    expect(dialog).toHaveTextContent("No saved boards yet");
    expect(within(dialog).getByRole("button", { name: "Close" })).toHaveFocus();
  });

  it("lists boards with map, item count and edit time, most recent first, and opens one", async () => {
    const user = userEvent.setup();
    const recent = new Date(Date.now() - 5 * 60_000).toISOString();
    storage.put(makeBoard("old", { name: "Old board", updated_at: "2026-01-01T00:00:00Z" }));
    storage.put(makeBoard("recent", { name: "Recent board", updated_at: recent }));
    render(<BoardMenu />);
    await choose(user, /Open board/);
    const rows = screen.getAllByTestId("board-row");
    expect(rows.map((row) => row.getAttribute("data-board-id"))).toEqual(["recent", "old"]);
    expect(rows[0]).toHaveTextContent("Recent board");
    expect(rows[0]).toHaveTextContent("Ascent");
    expect(rows[0]).toHaveTextContent("1 item");
    expect(rows[0]).toHaveTextContent("Edited 5 minutes ago");

    await user.click(within(rows[1]!).getByRole("button", { name: /^Old board/ }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(board().id).toBe("old");
    expect(trigger()).toHaveFocus();
  });

  it("moves between rows with the arrow keys and closes on Escape, returning focus", async () => {
    const user = userEvent.setup();
    storage.put(makeBoard("a", { name: "Row A", updated_at: "2026-02-01T00:00:00Z" }));
    storage.put(makeBoard("b", { name: "Row B", updated_at: "2026-01-01T00:00:00Z" }));
    render(<BoardMenu />);
    await choose(user, /Open board/);
    const rows = screen.getAllByTestId("board-row");
    const first = within(rows[0]!).getByRole("button", { name: /^Row A/ });
    const second = within(rows[1]!).getByRole("button", { name: /^Row B/ });
    expect(first).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(second).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(first).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger()).toHaveFocus();
  });

  it("marks the open board", async () => {
    const user = userEvent.setup();
    render(<BoardMenu />);
    loadSample();
    storage.put(sampleBoard());
    await choose(user, /Open board/);
    expect(screen.getByTestId("board-row")).toHaveTextContent("Open now");
  });

  it("deletes a board from the list after confirmation and returns to the list", async () => {
    const user = userEvent.setup();
    storage.put(makeBoard("a", { name: "Keep me" }));
    storage.put(makeBoard("b", { name: "Remove me" }));
    render(<BoardMenu />);
    await choose(user, /Open board/);
    await user.click(screen.getByRole("button", { name: 'Delete "Remove me"' }));
    const confirm = screen.getByRole("alertdialog", { name: 'Delete "Remove me"?' });
    await user.click(within(confirm).getByRole("button", { name: "Delete board" }));
    expect(storage.get("b")).toBeNull();
    const dialog = screen.getByRole("dialog", { name: "Open a board" });
    expect(within(dialog).queryByText("Remove me")).toBeNull();
    expect(within(dialog).getByText("Keep me")).toBeInTheDocument();
  });
});

describe("Delete board", () => {
  const openConfirm = async (user: User) => {
    loadSample();
    storage.put(sampleBoard());
    await choose(user, /Delete board/);
    return screen.getByRole("alertdialog");
  };

  it("names the board and the number of items, with focus on the safe choice", async () => {
    const user = userEvent.setup();
    render(<BoardMenu />);
    const dialog = await openConfirm(user);
    expect(dialog).toHaveAccessibleName('Delete "Sample: A execute notes"?');
    expect(dialog).toHaveAccessibleDescription(/5 items/);
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
  });

  it("keeps focus inside with Tab and Shift+Tab", async () => {
    const user = userEvent.setup();
    render(<BoardMenu />);
    const dialog = await openConfirm(user);
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    const del = within(dialog).getByRole("button", { name: "Delete board" });
    await user.tab();
    expect(del).toHaveFocus();
    await user.tab();
    expect(cancel).toHaveFocus();
    await user.tab({ shift: true });
    expect(del).toHaveFocus();
  });

  it("does nothing on Cancel or Escape, and returns focus to the menu button", async () => {
    const user = userEvent.setup();
    render(<BoardMenu />);
    await openConfirm(user);
    await user.keyboard("{Escape}");
    expect(storage.get("board-sample-001")).not.toBeNull();
    expect(trigger()).toHaveFocus();
    await choose(user, /Delete board/);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(board().id).toBe("board-sample-001");
  });

  it("deletes the open board on confirm and leaves a new empty one", async () => {
    const user = userEvent.setup();
    render(<BoardMenu />);
    const dialog = await openConfirm(user);
    await user.click(within(dialog).getByRole("button", { name: "Delete board" }));
    expect(storage.get("board-sample-001")).toBeNull();
    expect(board().items).toEqual([]);
    expect(screen.getByTestId("board-notice")).toHaveTextContent('Deleted "Sample: A execute notes".');
  });
});

describe("Import file", () => {
  const openImport = async (user: User) => {
    await choose(user, /Import file/);
    return screen.getByRole("dialog", { name: "Import a board" });
  };
  const fileOf = (content: string, name = "board.motifboard.json") =>
    new File([content], name, { type: "application/json" });

  it("imports a chosen file, closes, and tells the person", async () => {
    const user = userEvent.setup();
    render(<BoardMenu />);
    await openImport(user);
    await user.upload(screen.getByTestId("import-input"), fileOf(JSON.stringify(sampleBoard())));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(board().id).toBe("board-sample-001");
    expect(screen.getByTestId("board-notice")).toHaveTextContent('Imported "Sample: A execute notes".');
    expect(trigger()).toHaveFocus();
  });

  it("shows readable errors for a bad file and changes nothing", async () => {
    const user = userEvent.setup();
    render(<BoardMenu />);
    const before = board();
    const dialog = await openImport(user);
    await user.upload(
      screen.getByTestId("import-input"),
      fileOf(JSON.stringify({ ...sampleBoard(), orientation: "sideways", extra: 1 })),
    );
    const error = await within(dialog).findByTestId("import-error");
    expect(error).toHaveTextContent("This file is not a valid board.");
    expect(error).toHaveTextContent("orientation");
    expect(error).toHaveTextContent('unknown field "extra"');
    expect(error).toHaveTextContent("Nothing was changed.");
    expect(board()).toBe(before);
    expect(screen.getByRole("dialog", { name: "Import a board" })).toBeInTheDocument();
  });

  it("explains a file that is not JSON", async () => {
    const user = userEvent.setup();
    render(<BoardMenu />);
    await openImport(user);
    await user.upload(screen.getByTestId("import-input"), fileOf("not json at all"));
    expect(await screen.findByTestId("import-error")).toHaveTextContent("This file is not valid JSON.");
  });

  it("accepts a file dropped on the import zone", async () => {
    const user = userEvent.setup();
    render(<BoardMenu />);
    await openImport(user);
    const file = fileOf(JSON.stringify(sampleBoard()));
    fireEvent.drop(screen.getByTestId("import-zone"), { dataTransfer: { files: [file], types: ["Files"] } });
    await waitFor(() => expect(board().id).toBe("board-sample-001"));
  });

  it("still closes on Escape, and Tab still comes back inside, when focus has fallen to the page", async () => {
    const user = userEvent.setup();
    render(<BoardMenu />);
    const dialog = await openImport(user);
    (document.activeElement as HTMLElement).blur();
    expect(document.body).toHaveFocus();
    await user.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);
    (document.activeElement as HTMLElement).blur();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger()).toHaveFocus();
  });

  it("restricts the picker to json files", async () => {
    const user = userEvent.setup();
    render(<BoardMenu />);
    await openImport(user);
    expect(screen.getByTestId("import-input")).toHaveAttribute("accept", ".json,application/json");
  });
});
