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
  fireEvent.change(screen.getByRole("textbox", { name: "Public title" }), { target: { value: "Practice 🏆" } });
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
  fireEvent.change(screen.getByRole("textbox", { name: "Public title" }), { target: { value: "Notes" } });
  write.mockRejectedValueOnce(new Error("Permission denied"));
  fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Copy the link manually" }))
    .toHaveAttribute("readonly"));
});

it("leaves out notes that name the match", async () => {
  // Invented match.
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

const sharedLines = (write: ReturnType<typeof vi.fn>) =>
  JSON.parse(decodeURIComponent(new URL(write.mock.calls[0][0]).hash.slice(4)));

it("never shares the saved title, even one saved with only part of the match left in it", async () => {
  // Invented match. An evaluation saved before D-036 could hold the match as its title; the coach removed the date.
  const write = openShare([{ id: "a", kind: "heading", text: "Warm up" }],
    "North vs South - Ascent", "North vs South - Ascent, 1 Jan 2030");
  expect(screen.queryByText(/North vs South/i)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
  await screen.findByText("Public link copied.");
  expect(write.mock.calls[0][0]).not.toMatch(/North|South|Ascent/i);
  expect(sharedLines(write)).toEqual([["h1", "Evaluation"], ["h2", "Warm up"]]);
});

it("heads the link with the public title the coach types in the dialog, empty at first", async () => {
  const write = openShare([{ id: "a", kind: "text", text: "Trade faster" }], "Saved title");
  const title = screen.getByRole("textbox", { name: "Public title" });
  expect(title).toHaveValue("");
  fireEvent.change(title, { target: { value: "  Week 3 notes  " } });
  fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
  await screen.findByText("Public link copied.");
  expect(sharedLines(write)).toEqual([["h1", "Week 3 notes"], ["p", "Trade faster"]]);
});

it("won't copy a public title that names the match", () => {
  openShare([{ id: "a", kind: "text", text: "Trade faster" }], "", "North vs South - Ascent, 1 Jan 2030");
  fireEvent.change(screen.getByRole("textbox", { name: "Public title" }),
    { target: { value: "north vs south - ascent, 1 jan 2030" } });
  expect(screen.getByText("Write a public title that does not name this match.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Copy link" })).toBeDisabled();
});
