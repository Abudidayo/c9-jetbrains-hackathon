import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { EvaluationShare } from "./EvaluationShare";
import type { EvaluationBlock } from "./useEvaluation";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function openShare(blocks: EvaluationBlock[], title = "Practice 🏆", matchTitle?: string) {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const { container } = render(
    <EvaluationShare evaluation={{ title, blocks, status: "In progress" }} matchTitle={matchTitle} />,
  );
  const dialog = container.querySelector("dialog")!;
  dialog.showModal = () => { dialog.open = true; };
  fireEvent.click(screen.getByRole("button", { name: "Copy public link" }));
  return writeText;
}

it("copies only explicitly included text in the fragment, keeping order and unicode", async () => {
  const write = openShare([
    { id: "a", kind: "heading", text: "Warm up" },
    { id: "b", kind: "text", text: "Private note" },
    { id: "c", kind: "little_homie", text: "Generated content" },
    { id: "d", kind: "snapshot", title: "Round", note: "Caption", note_by_little_homie: false, view: null },
    { id: "e", kind: "text", text: "A & B\n#2" },
  ]);
  expect(write).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText("Private note"));
  fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
  await screen.findByText("Public link copied.");
  const link = new URL(write.mock.calls[0][0]);
  expect(link.search).toBe("");
  expect(JSON.parse(decodeURIComponent(link.hash.slice(4)))).toEqual([
    ["h1", "Practice 🏆"], ["h2", "Warm up"], ["p", "A & B\n#2"],
  ]);
});

it("rejects an empty selection and oversized links", () => {
  openShare([{ id: "a", kind: "text", text: "夏".repeat(4000) }], "");
  const copy = screen.getByRole("button", { name: "Copy link" });
  expect(copy).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox"));
  expect(copy).toBeDisabled();
});

it("offers manual copying if the browser blocks the clipboard", async () => {
  const write = openShare([]);
  write.mockRejectedValueOnce(new Error("Permission denied"));
  fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
  await waitFor(() => expect(screen.getByRole("textbox")).toHaveAttribute("readonly"));
});

it("leaves out text that names the match, such as a title saved with the match in it", async () => {
  // Invented match. A title like this could be saved before the match was only shown in the title's place.
  const write = openShare([
    { id: "a", kind: "heading", text: "Warm up" },
    { id: "b", kind: "text", text: "Recap of north  vs south - ASCENT, 1 Jan 2030" },
  ], "North vs South - Ascent, 1 Jan 2030 review", "North vs South - Ascent, 1 Jan 2030");
  expect(screen.queryByText(/North vs South/i)).not.toBeInTheDocument();
  expect(screen.getByText("Text that names this match is left out, so the match stays on this machine.")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
  await screen.findByText("Public link copied.");
  const shared = JSON.parse(decodeURIComponent(new URL(write.mock.calls[0][0]).hash.slice(4)));
  expect(shared).toEqual([["h1", "Evaluation"], ["h2", "Warm up"]]);
});
