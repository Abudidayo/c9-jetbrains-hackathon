import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBoardPersistence, setBoardPersistence } from "@/board/persistence/persistence";
import { createMemoryBoardStorage, createSafeBoardStorage } from "@/board/persistence/boardStorage";
import { useAppStore } from "@/store";
import { cancelActivity, closeImportDialog } from "./importFlow";
import { ImportEntry } from "./ImportEntry";
import { useImportStore } from "./importStore";
import { setMatchStorage } from "./storage";
import {
  createMemoryMatchStorage,
  createSafeMatchStorage,
  type SafeMatchStorage,
} from "./storage/matchStorage";
import { deferred, fileOf, makeMatch, matchFile } from "./testSupport";
import { PRIVACY_STATEMENT } from "./errorText";

let storage: SafeMatchStorage;

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
  useImportStore.setState(useImportStore.getInitialState(), true);
  storage = createSafeMatchStorage(createMemoryMatchStorage());
  setMatchStorage(storage);
  setBoardPersistence(
    createBoardPersistence({ storage: createSafeBoardStorage(createMemoryBoardStorage()) }),
  );
});

afterEach(() => {
  cancelActivity();
  closeImportDialog();
  setMatchStorage(null);
  setBoardPersistence(null);
});

async function openDialog() {
  const user = userEvent.setup();
  render(<ImportEntry />);
  await user.click(screen.getByRole("button", { name: "Import match" }));
  return { user, dialog: await screen.findByRole("dialog", { name: "Import a match" }) };
}

const input = () => screen.getByTestId("import-input");

describe("import dialog", () => {
  it("opens from the top bar button with the privacy statement, accepted types and the library line", async () => {
    const { dialog } = await openDialog();
    expect(within(dialog).getByText(PRIVACY_STATEMENT)).toBeInTheDocument();
    const types = within(dialog)
      .getAllByTestId("accepted-type")
      .map((item) => item.textContent);
    expect(types).toEqual([".json MatchTimeline JSON", ".vrf Replay file, not supported yet in this build"]);
    expect(within(dialog).getByText("Up to 50 MB.")).toBeInTheDocument();
    expect(await within(dialog).findByTestId("library-empty")).toBeInTheDocument();
    expect(within(dialog).getByTestId("stored-locally")).toHaveTextContent("Stored in this browser only.");
    expect(within(dialog).getByTestId("load-sample")).toBeInTheDocument();
  });

  it("focuses the choose-file button and closes with Escape, returning focus to the button", async () => {
    const { user } = await openDialog();
    expect(screen.getByTestId("choose-file")).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Import match" })).toHaveFocus();
  });

  it("imports a chosen file, shows the success view and then the new match", async () => {
    const { user } = await openDialog();
    await user.upload(input(), matchFile(makeMatch({ id: "m1", teams: ["Cloud9", "Sentinels"] }), "c9.json"));
    const success = await screen.findByTestId("import-success");
    expect(success).toHaveTextContent("Ascent: Cloud9 vs Sentinels");
    expect(success).toHaveTextContent("3 rounds");
    expect(success).toHaveTextContent("Imported file");
    expect(success).toHaveTextContent("Stored in this browser only.");
    expect(screen.getByRole("dialog", { name: "Match imported" })).toBeInTheDocument();
    expect(screen.getByTestId("import-done")).toHaveFocus();
    expect(useAppStore.getState().match?.match.id).toBe("m1");

    await user.click(screen.getByTestId("import-another"));
    expect(await screen.findByTestId("library-row")).toHaveTextContent("Cloud9");
    expect(screen.getByTestId("library-row")).toHaveTextContent("Open now");
  });

  it("shows progress with stage text, an accessible progress bar and a cancel button", async () => {
    const { user } = await openDialog();
    const file = matchFile();
    const held = deferred<string>();
    file.text = () => held.promise;
    fireEvent.change(input(), { target: { files: [file] } }); // user.upload would leave focus on the hidden input
    const progress = await screen.findByTestId("import-progress");
    expect(within(progress).getByTestId("import-stage")).toHaveTextContent("Reading the file...");
    expect(within(progress).getByRole("progressbar", { name: "Import progress" })).toHaveAttribute(
      "aria-valuetext",
      "Reading the file",
    );
    expect(screen.getByRole("status")).toHaveTextContent("Reading the file.");
    await waitFor(() => expect(screen.getByTestId("import-cancel")).toHaveFocus());

    await user.click(screen.getByTestId("import-cancel"));
    expect(await screen.findByTestId("import-zone")).toBeInTheDocument();
    held.resolve("{}");
    expect(useAppStore.getState().match).toBeNull();
  });

  it("Escape during an import cancels it and stays in the dialog", async () => {
    const { user } = await openDialog();
    const file = matchFile();
    file.text = () => deferred<string>().promise;
    await user.upload(input(), file);
    await screen.findByTestId("import-progress");
    await user.keyboard("{Escape}");
    expect(await screen.findByTestId("import-zone")).toBeInTheDocument();
  });

  it("shows readable errors for a bad file, announces them and leaves the match alone", async () => {
    const { user } = await openDialog();
    await user.upload(input(), fileOf(JSON.stringify({ schema_version: "0.1.0" }), "bad.json"));
    const error = await screen.findByTestId("import-error");
    expect(error).toHaveAttribute("data-code", "invalid_format");
    expect(error).toHaveTextContent("This is not a valid match file");
    expect(error).toHaveTextContent('missing required field "source"');
    expect(error).toHaveTextContent("Nothing was changed.");
    expect(screen.getByTestId("import-retry")).toHaveFocus();
    expect(useAppStore.getState().match).toBeNull();
  });

  it("shows the not-supported message for a .vrf file", async () => {
    await openDialog();
    fireEvent.change(input(), { target: { files: [fileOf("x", "round.vrf", "application/octet-stream")] } });
    expect(await screen.findByTestId("import-error")).toHaveTextContent(
      "Replay files (.vrf) are not supported yet in this build.",
    );
  });

  it("asks about the board with the new board as the default, and Cancel import changes nothing", async () => {
    const { makeBoard } = await import("@/board/persistence/testSupport");
    useAppStore.getState().replaceBoard(makeBoard("b1"));
    const { user } = await openDialog();
    await user.upload(
      input(),
      matchFile(makeMatch({ id: "bind", mapId: "2c9d57ec-4431-9c5e-2939-8f9ef6dd5cba", mapName: "Bind" })),
    );
    const dialog = await screen.findByRole("dialog", { name: "Use your board with this match?" });
    expect(dialog).toHaveAccessibleDescription(
      /has 1 item placed on Ascent, but this match \(Team Alpha vs Team Beta\) is on Bind/,
    );
    expect(screen.getByTestId("board-new")).toHaveFocus();
    expect(screen.getByTestId("board-new")).toHaveTextContent("Open a new board for this match");
    expect(screen.getByTestId("board-keep")).toHaveTextContent("Keep this board");
    await user.click(screen.getByTestId("board-cancel"));
    expect(await screen.findByTestId("import-zone")).toBeInTheDocument();
    expect(useAppStore.getState().match).toBeNull();
    expect(useAppStore.getState().board?.id).toBe("b1");
  });

  it("removes a stored match only after a confirmation in its row", async () => {
    await storage.put(
      {
        id: "m1",
        mapName: "Ascent",
        mapId: null,
        teamNames: ["Cloud9", "Sentinels"],
        rounds: 24,
        sourceKind: "manual",
        synthetic: false,
        importedAt: new Date().toISOString(),
        sizeBytes: 2_400_000,
        fileName: "c9.json",
        schemaVersion: "0.1.0",
      },
      makeMatch({ id: "m1" }),
    );
    const { user } = await openDialog();
    const row = await screen.findByTestId("library-row");
    expect(row).toHaveTextContent("24 rounds");
    expect(row).toHaveTextContent("Imported file");
    expect(row).toHaveTextContent("2.4 MB");
    await user.click(within(row).getByRole("button", { name: /^Remove Ascent/ }));
    expect(within(row).getByRole("alert")).toHaveTextContent("Remove this match from this browser?");
    await user.click(within(row).getByRole("button", { name: "Cancel" }));
    expect(await storage.list()).toHaveLength(1);
    await user.click(within(row).getByRole("button", { name: /^Remove Ascent/ }));
    await user.click(within(row).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(screen.queryByTestId("library-row")).toBeNull());
    expect(await storage.list()).toEqual([]);
    expect(screen.getByTestId("library-notice")).toHaveTextContent("Removed Ascent: Cloud9 vs Sentinels");
  });

  it("opens a stored match from the library and closes the dialog", async () => {
    await storage.put(
      {
        id: "m1",
        mapName: "Ascent",
        mapId: null,
        teamNames: ["Team Alpha", "Team Beta"],
        rounds: 3,
        sourceKind: "manual",
        synthetic: false,
        importedAt: new Date().toISOString(),
        sizeBytes: 100,
        fileName: null,
        schemaVersion: "0.1.0",
      },
      makeMatch({ id: "m1" }),
    );
    const { user } = await openDialog();
    await user.click(await screen.findByRole("button", { name: /^Open Ascent/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(useAppStore.getState().match?.match.id).toBe("m1");
  });

  it("keeps Tab inside the dialog", async () => {
    const { user } = await openDialog();
    const dialog = screen.getByRole("dialog");
    for (let i = 0; i < 12; i++) {
      await user.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
  });
});

describe("full-window drop overlay", () => {
  const fileDrag = (type: string, files: File[] = []) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: { types: ["Files"], files, dropEffect: "none" } });
    return event;
  };
  const tokenDrag = (type: string) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", {
      value: { types: ["application/x-motif-token", "text/plain"], files: [] },
    });
    return event;
  };

  it("appears when a file is dragged over the window and goes away when it leaves", () => {
    render(<ImportEntry />);
    expect(screen.queryByTestId("drop-overlay")).toBeNull();
    act(() => void window.dispatchEvent(fileDrag("dragenter")));
    expect(screen.getByTestId("drop-overlay")).toHaveTextContent("Drop a match file to import it");
    act(() => void window.dispatchEvent(fileDrag("dragleave")));
    expect(screen.queryByTestId("drop-overlay")).toBeNull();
  });

  it("ignores the token palette's own drag and drop", () => {
    render(<ImportEntry />);
    act(() => void window.dispatchEvent(tokenDrag("dragenter")));
    expect(screen.queryByTestId("drop-overlay")).toBeNull();
    const over = tokenDrag("dragover");
    window.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(false); // the map's own drop handling decides
    const drop = tokenDrag("drop");
    window.dispatchEvent(drop);
    expect(drop.defaultPrevented).toBe(false);
  });

  it("imports the dropped file and opens the dialog", async () => {
    render(<ImportEntry />);
    act(() => void window.dispatchEvent(fileDrag("dragenter")));
    const drop = fileDrag("drop", [matchFile(makeMatch({ id: "dropped" }), "dropped.json")]);
    act(() => void window.dispatchEvent(drop));
    expect(drop.defaultPrevented).toBe(true);
    expect(screen.queryByTestId("drop-overlay")).toBeNull();
    expect(await screen.findByTestId("import-success")).toBeInTheDocument();
    expect(useAppStore.getState().match?.match.id).toBe("dropped");
  });

  it("lets a file drop be handled (not open in the tab) while an import is busy, without importing", async () => {
    const { user } = await openDialog();
    const file = matchFile();
    file.text = () => deferred<string>().promise;
    await user.upload(input(), file);
    await screen.findByTestId("import-progress");
    act(() => void window.dispatchEvent(fileDrag("dragenter")));
    expect(screen.queryByTestId("drop-overlay")).toBeNull();
    const drop = fileDrag("drop", [matchFile(makeMatch({ id: "other" }))]);
    act(() => void window.dispatchEvent(drop));
    expect(drop.defaultPrevented).toBe(true);
    expect(screen.getByTestId("import-progress")).toBeInTheDocument();
  });

  it("the dialog's own drop zone is inert for drops (the window handles them)", async () => {
    await openDialog();
    fireEvent.dragOver(screen.getByTestId("import-zone"));
    expect(screen.getByTestId("import-zone")).toBeInTheDocument();
  });
});

describe("drops meant for another dialog", () => {
  const fileEvent = (type: string, files: File[] = []) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: { types: ["Files"], files, dropEffect: "none" } });
    return event;
  };

  it("leaves file drags alone while another modal dialog is open (the boards menu's import has its own drop zone)", () => {
    render(
      <>
        <ImportEntry />
        <div role="dialog" aria-modal="true" aria-label="Import a board" />
      </>,
    );
    act(() => void window.dispatchEvent(fileEvent("dragenter")));
    expect(screen.queryByTestId("drop-overlay")).toBeNull();
    const over = fileEvent("dragover");
    window.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(false);
    const drop = fileEvent("drop", [matchFile()]);
    window.dispatchEvent(drop);
    expect(useImportStore.getState().open).toBe(false);
  });

  it("does not import a drop that something else already handled", () => {
    render(<ImportEntry />);
    act(() => void window.dispatchEvent(fileEvent("dragenter")));
    const drop = fileEvent("drop", [matchFile()]);
    drop.preventDefault(); // as the boards menu's drop zone does
    act(() => void window.dispatchEvent(drop));
    expect(screen.queryByTestId("drop-overlay")).toBeNull();
    expect(useImportStore.getState().open).toBe(false);
  });
});
