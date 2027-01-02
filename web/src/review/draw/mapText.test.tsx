import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { workService } from "../workService.testing";
import { DrawingTools } from "./DrawingTools";
import { useDrawingEditor, type DrawingEditor } from "./useDrawingEditor";

// Invented games with no drawings yet. Each check uses its own game, as the page keeps drawings in memory.
const empty = { schema_version: 2, updated_at: "2030-01-01T00:00:00Z", content: [] };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function typeOnMap(game: string) {
  workService({ [`/api/work/games/${game}/drawings`]: empty });
  let editor: DrawingEditor | undefined;
  function Tools({ canEdit }: { canEdit: boolean }) {
    editor = useDrawingEditor(game, true, canEdit);
    // As on the Replay: someone who can only view has no drawing tools.
    return canEdit ? <DrawingTools editor={editor} returnToMap={() => {}} /> : null;
  }
  const page = render(<Tools canEdit />);
  await waitFor(() => expect(editor?.enabled).toBe(true));
  act(() => editor!.setPlace("Replay:1"));
  act(() => editor!.setTextPoint({ x: 100, y: 100 }));
  await userEvent.type(screen.getByRole("textbox", { name: "Map text" }), "Mid smoke at 40");
  return { page, Tools, editor: () => editor! };
}

const leaveAsks = () => {
  const leaving = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leaving);
  return leaving.defaultPrevented;
};

it("keeps the words being typed on the map through Can view and back", async () => {
  const { page, Tools } = await typeOnMap("invented-map-text-view");
  page.rerender(<Tools canEdit={false} />);
  expect(screen.queryByRole("textbox", { name: "Map text" })).not.toBeInTheDocument();
  page.rerender(<Tools canEdit />);
  expect(screen.getByRole("textbox", { name: "Map text" })).toHaveValue("Mid smoke at 40");
});

it("asks before the page closes while words are being typed on the map, and not once they are added", async () => {
  const { editor } = await typeOnMap("invented-map-text-leave");
  expect(leaveAsks()).toBe(true);
  await userEvent.keyboard("{Enter}");
  expect(editor().textPoint).toBeUndefined();
  // The new text is saved; then nothing is left to lose.
  await waitFor(() => expect(leaveAsks()).toBe(false));
});
