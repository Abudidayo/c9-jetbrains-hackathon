import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { components } from "../../api/schema";
import { EvaluationShare } from "./EvaluationShare";
import { namesMatch, noMatch, sharedMatch, type SharedMatch } from "./EvaluationShareMatch";
import type { EvaluationBlock } from "./useEvaluation";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// An invented game: the coach's team North beat South 13-11 on Ascent on 1 Jan 2030.
const game = {
  id: "invented.1", added: true, event: null, stage: null, map: "Ascent", missing: {}, score_scope: "all rounds in this game",
  source: "invented", started_at: "2030-01-01T18:00:00Z",
  teams: [
    { id: "north", name: "North", rounds_won: 13, missing: {} },
    { id: "south", name: "South", rounds_won: 11, missing: {} },
  ],
} satisfies components["schemas"]["Game"];
const match = sharedMatch(game, "North vs South - Ascent, 1 Jan 2030", "north");

function openShare(blocks: EvaluationBlock[], title = "Practice 🏆", shared: SharedMatch = match) {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const { container } = render(
    <EvaluationShare evaluation={{ title, blocks, status: "In progress" }} match={shared} />,
  );
  const dialog = container.querySelector("dialog")!;
  dialog.showModal = () => { dialog.open = true; };
  fireEvent.click(screen.getByRole("button", { name: "Copy public link" }));
  return writeText;
}

const sharedLines = (write: ReturnType<typeof vi.fn>) =>
  JSON.parse(decodeURIComponent(new URL(write.mock.calls[0][0]).hash.slice(4)));
const publicTitle = () => screen.getByRole("textbox", { name: "Public title" });
const copyLink = () => screen.getByRole("button", { name: "Copy link" });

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
  fireEvent.click(copyLink());
  await screen.findByText("Public link copied. Paste it wherever you want to share your notes.");
  const link = new URL(write.mock.calls[0][0]);
  expect(link.search).toBe("");
  expect(sharedLines(write)).toEqual([["h1", "Practice 🏆"], ["h2", "Warm up"], ["p", "A & B\n#2"]]);
});

it("starts with the saved title and shares it, with no headings or body text", async () => {
  // Abudi's case: an evaluation with its own title and nothing else could not be shared without retyping the title.
  const write = openShare([], "Retake drills");
  expect(publicTitle()).toHaveValue("Retake drills");
  expect(copyLink()).toBeEnabled();
  expect(screen.queryByText(/Nothing to share/)).not.toBeInTheDocument();
  expect(screen.getByText(/The link will show only the public title\. To share notes too, add headings or body/))
    .toBeVisible();
  fireEvent.click(copyLink());
  await screen.findByText(/^Public link copied\./);
  expect(sharedLines(write)).toEqual([["h1", "Retake drills"]]);
});

it("lets the coach change the public title without changing the saved one", async () => {
  const write = openShare([{ id: "a", kind: "text", text: "Trade faster" }], "Saved title");
  fireEvent.change(publicTitle(), { target: { value: "  Week 3 notes  " } });
  fireEvent.click(copyLink());
  await screen.findByText(/^Public link copied\./);
  expect(sharedLines(write)).toEqual([["h1", "Week 3 notes"], ["p", "Trade faster"]]);
});

it.each([
  ["the whole match", "North vs South - Ascent, 1 Jan 2030"],
  ["part of the match", "North vs South - Ascent"],
  ["the other team", "Retakes against south"],
  ["the date", "Ascent, 1 January 2030"],
  ["the date as numbers", "Review 2030-01-01"],
  ["the score", "Won 13 - 11"],
])("leaves a saved title that names %s out of the box and says why", async (_, saved) => {
  const write = openShare([{ id: "a", kind: "heading", text: "Warm up" }], saved);
  expect(publicTitle()).toHaveValue("");
  expect(screen.getByText("Your title names the match, so type a public one.")).toBeVisible();
  fireEvent.click(copyLink());
  await screen.findByText(/^Public link copied\./);
  expect(write.mock.calls[0][0]).not.toMatch(/North|South|Ascent|2030|13/i);
  expect(sharedLines(write)).toEqual([["h1", "Evaluation"], ["h2", "Warm up"]]);
});

it("asks for a public title when the page shows the match as the title", () => {
  openShare([], "");
  expect(publicTitle()).toHaveValue("");
  expect(screen.getByText("Your evaluation shows the match as its title, so type a public one.")).toBeVisible();
  expect(copyLink()).toBeDisabled();
  fireEvent.change(publicTitle(), { target: { value: "Week 3" } });
  expect(screen.queryByText(/shows the match as its title/)).not.toBeInTheDocument();
  expect(copyLink()).toBeEnabled();
});

it("says what to do when there is nothing to share", () => {
  openShare([], "", noMatch);
  expect(copyLink()).toBeDisabled();
  expect(screen.getByRole("status")).toHaveTextContent(
    "Nothing to share yet. Type a public title, or add headings or body text to the evaluation.");

  cleanup();
  openShare([{ id: "a", kind: "text", text: "Trade faster" }], "", noMatch);
  fireEvent.click(screen.getByRole("checkbox"));
  expect(copyLink()).toBeDisabled();
  expect(screen.getByRole("status")).toHaveTextContent("Nothing to share yet. Type a public title or check some text.");
});

it("rejects oversized links and says how to shorten them", () => {
  openShare([{ id: "a", kind: "text", text: "夏".repeat(4000) }], "Notes");
  expect(copyLink()).toBeDisabled();
  expect(screen.getByRole("status")).toHaveTextContent("This link is too long. Uncheck some text to make it shorter.");
  fireEvent.click(screen.getByRole("checkbox"));
  expect(copyLink()).toBeEnabled();
});

it("offers manual copying if the browser blocks the clipboard", async () => {
  const write = openShare([], "Notes");
  write.mockRejectedValueOnce(new Error("Permission denied"));
  fireEvent.click(copyLink());
  const manual = await screen.findByRole("textbox", {
    name: "Your browser did not let us copy the link. Select it here and copy it yourself.",
  });
  await waitFor(() => expect(manual).toHaveAttribute("readonly"));
});

it("leaves out notes that name the match, and keeps the coach's own team and the map", async () => {
  const write = openShare([
    { id: "a", kind: "heading", text: "Warm up" },
    { id: "b", kind: "text", text: "Recap of north  vs south - ASCENT, 1 Jan 2030" },
    { id: "c", kind: "text", text: "South's B retake was slow" },
    { id: "d", kind: "text", text: "Closed it out 11-13" },
    { id: "e", kind: "text", text: "North holds B on Ascent with two" },
    { id: "f", kind: "text", text: "Southpaw stance" },
  ], "");
  expect(screen.queryByText(/vs south|retake was slow|11-13/i)).not.toBeInTheDocument();
  expect(screen.getByText(/^Text that names the match \(the other team, the date or the score\) is left out/))
    .toBeVisible();
  fireEvent.change(publicTitle(), { target: { value: "Week 3" } });
  fireEvent.click(copyLink());
  await screen.findByText(/^Public link copied\./);
  expect(sharedLines(write)).toEqual([
    ["h1", "Week 3"], ["h2", "Warm up"], ["p", "North holds B on Ascent with two"], ["p", "Southpaw stance"],
  ]);
});

it("won't copy a public title that names the match", () => {
  openShare([{ id: "a", kind: "text", text: "Trade faster" }], "");
  fireEvent.change(publicTitle(), { target: { value: "vs SOUTH" } });
  expect(screen.getByText(
    "This title names the match. Type one that leaves out the other team, the date and the score.")).toBeVisible();
  expect(copyLink()).toBeDisabled();
});

it("treats both teams as the other team when the coach's team is not known", () => {
  const unknown = sharedMatch(game, "North vs South - Ascent, 1 Jan 2030", null);
  expect(namesMatch("North retakes", unknown)).toBe(true);
  expect(namesMatch("North retakes", match)).toBe(false);
  expect(namesMatch("Ascent retakes", unknown)).toBe(false);
});

it("names only the parts of the match that are known", () => {
  const sparse = sharedMatch({ ...game, started_at: null, teams: [{ ...game.teams[0], rounds_won: null },
    { ...game.teams[1], name: null }] }, "North vs Unknown team - Ascent", "north");
  expect(sparse).toEqual({ title: "North vs Unknown team - Ascent", names: [], score: null });
  expect(namesMatch("North vs Unknown team - Ascent", sparse)).toBe(true);
  expect(namesMatch("Week 3 at 13-11", sparse)).toBe(false);
});
