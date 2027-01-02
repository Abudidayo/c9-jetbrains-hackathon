import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { components } from "../../api/schema";
import { CopyLink } from "./CopyLink";
import { namesMatch, noMatch, sharedMatch, type SharedMatch } from "./EvaluationShareMatch";
import { copiedWords, linkLimit, publicLink } from "./publicLink";
import type { EvaluationBlock } from "./useEvaluation";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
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

function showCopyLink(blocks: EvaluationBlock[], title = "Practice 🏆", shared: SharedMatch = match) {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  render(<CopyLink evaluation={{ title, blocks, status: "In progress" }} match={shared} />);
  return writeText;
}

const sharedLines = (link: string) => JSON.parse(decodeURIComponent(new URL(link).hash.slice(4)));
const copyLink = () => screen.getByRole("button", { name: "Copy link" });
const notice = () => screen.getByRole("status");

it("copies the link on one click and says so by the button, with no pop-up", async () => {
  const write = showCopyLink([
    { id: "a", kind: "heading", text: "Warm up" },
    { id: "b", kind: "text", text: "A & B\n#2" },
  ]);
  expect(notice()).toBeEmptyDOMElement();
  fireEvent.click(copyLink());
  await waitFor(() => expect(notice()).toHaveTextContent("Link copied"));
  expect(write).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  expect(copyLink()).toHaveAttribute("title", "Copy link");
  expect(sharedLines(write.mock.calls[0][0])).toEqual([["h1", "Practice 🏆"], ["h2", "Warm up"], ["p", "A & B\n#2"]]);
});

it("lets the notice go after a moment", async () => {
  vi.useFakeTimers();
  showCopyLink([{ id: "a", kind: "text", text: "Trade faster" }]);
  await act(async () => { fireEvent.click(copyLink()); });
  expect(notice()).toHaveTextContent("Link copied");
  act(() => vi.advanceTimersByTime(3000));
  expect(notice()).toBeEmptyDOMElement();
});

it("says how many notes were left out for naming the match", async () => {
  const write = showCopyLink([
    { id: "a", kind: "heading", text: "Warm up" },
    { id: "b", kind: "text", text: "Recap of north  vs south - ASCENT, 1 Jan 2030" },
    { id: "c", kind: "text", text: "South's B retake was slow" },
    { id: "d", kind: "text", text: "North holds B on Ascent with two" },
  ], "Won 13 - 11");
  fireEvent.click(copyLink());
  await waitFor(() => expect(notice()).toHaveTextContent("Link copied, title and 2 notes left out"));
  expect(write.mock.calls[0][0]).not.toMatch(/South|2030|13/i);
  expect(sharedLines(write.mock.calls[0][0])).toEqual([
    ["h1", "Evaluation"], ["h2", "Warm up"], ["p", "North holds B on Ascent with two"],
  ]);
});

it("says so in plain words when there is nothing to share", async () => {
  const write = showCopyLink([], "", noMatch);
  fireEvent.click(copyLink());
  await waitFor(() => expect(notice()).toHaveTextContent("Nothing to share yet"));
  expect(write).not.toHaveBeenCalled();

  cleanup();
  showCopyLink([{ id: "b", kind: "text", text: "Beat South" }], "");
  fireEvent.click(copyLink());
  await waitFor(() => expect(notice()).toHaveTextContent("Nothing to share: it all names the match"));
});

it("says in red when the text is too long for a link", async () => {
  const write = showCopyLink([{ id: "a", kind: "text", text: "夏".repeat(4000) }], "Notes");
  fireEvent.click(copyLink());
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("Too long for a link. Shorten the text.");
  expect(alert).toHaveClass("form-error");
  expect(write).not.toHaveBeenCalled();
});

it("offers the link in a field to copy by hand when the browser refuses, until the coach is done", async () => {
  const write = showCopyLink([], "Notes");
  write.mockRejectedValueOnce(new Error("Permission denied"));
  fireEvent.click(copyLink());
  const field = await screen.findByRole("textbox", { name: "Couldn't copy. Copy it from here:" });
  expect(field).toHaveAttribute("readonly");
  expect((field as HTMLInputElement).value).toContain("#v1.");
  expect(screen.getByText("Couldn't copy. Copy it from here:")).toHaveClass("form-error");
  fireEvent.keyDown(field, { key: "Escape" });
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  expect(copyLink()).toHaveFocus();
});

it("keeps the link to copy by hand inside the evaluation when the window gets narrower", async () => {
  const writeText = vi.fn().mockRejectedValue(new Error("Permission denied"));
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  let pageLeft = 0;
  const rect = (left: number, right: number) => ({ left, right, top: 0, bottom: 40, x: left, y: 0, width: right - left, height: 40 });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains("evaluation-page")) return rect(pageLeft, 1000) as DOMRect;
    // The notice hangs left of the button, by its right edge.
    if (this.classList.contains("evaluation-notice")) {
      const moved = Number.parseFloat(this.style.translate) || 0;
      return rect(700 + moved, 950 + moved) as DOMRect;
    }
    return rect(0, 0) as DOMRect;
  });
  render(
    <div className="evaluation-page">
      <CopyLink evaluation={{ title: "Notes", blocks: [], status: "In progress" }} match={match} />
    </div>,
  );
  fireEvent.click(copyLink());
  const notice = (await screen.findByRole("textbox")).closest<HTMLElement>(".evaluation-notice")!;
  expect(notice.style.translate).toBe("");
  pageLeft = 760;
  act(() => { window.dispatchEvent(new Event("resize")); });
  expect(notice.style.translate).toBe("68px");
});

it("says what was left out beside a link to copy by hand too", async () => {
  const write = showCopyLink([
    { id: "a", kind: "text", text: "Beat South" },
    { id: "b", kind: "text", text: "Trade faster" },
  ], "Won 13 - 11");
  write.mockRejectedValueOnce(new Error("Permission denied"));
  fireEvent.click(copyLink());
  expect(await screen.findByRole("alert")).toHaveTextContent("title and 1 note left out");
});

it("shares only the headings and text the coach wrote, never snapshots, little homie or a note's moment", () => {
  const shared = publicLink({
    title: "Practice",
    status: "In progress",
    blocks: [
      { id: "a", kind: "heading", text: "Warm up" },
      { id: "b", kind: "text", text: "Watch the lurk", moment: { round_number: 7, seconds: 42 } },
      { id: "c", kind: "little_homie", text: "Generated content" },
      { id: "d", kind: "snapshot", title: "Round", note: "Caption", note_by_little_homie: false, view: null },
      { id: "e", kind: "text", text: "   " },
    ],
  }, match);
  if (shared.kind !== "ready") throw new Error("Expected a link");
  expect(sharedLines(shared.link)).toEqual([["h1", "Practice"], ["h2", "Warm up"], ["p", "Watch the lurk"]]);
  expect(shared.link).not.toMatch(/round_number|Generated|Caption/);
});

it("shares a title alone, and heads a link without a title of the coach's own 'Evaluation'", () => {
  const titleOnly = publicLink({ title: "Retake drills", status: "In progress", blocks: [] }, match);
  expect(titleOnly.kind === "ready" && sharedLines(titleOnly.link)).toEqual([["h1", "Retake drills"]]);
  const noTitle = publicLink({ title: "", status: "In progress", blocks: [{ id: "a", kind: "text", text: "Trade" }] }, match);
  expect(noTitle.kind === "ready" && sharedLines(noTitle.link)).toEqual([["h1", "Evaluation"], ["p", "Trade"]]);
  expect(noTitle.kind === "ready" && noTitle.titleLeftOut).toBe(false);
});

it.each([
  ["the whole match", "North vs South - Ascent, 1 Jan 2030"],
  ["part of the match", "North vs South - Ascent"],
  ["the other team", "Retakes against south"],
  ["the date", "Ascent, 1 January 2030"],
  ["the date as numbers", "Review 2030-01-01"],
  ["the date with a time", "Review 2030-01-01T18:00:00Z"],
  ["the score", "Won 13 - 11"],
])("leaves out a title that names %s", (_, title) => {
  const shared = publicLink({ title, status: "In progress", blocks: [{ id: "a", kind: "heading", text: "Warm up" }] }, match);
  if (shared.kind !== "ready") throw new Error("Expected a link");
  expect(shared.titleLeftOut).toBe(true);
  expect(shared.link).not.toMatch(/North|South|Ascent|2030|13/i);
  expect(sharedLines(shared.link)).toEqual([["h1", "Evaluation"], ["h2", "Warm up"]]);
});

it("keeps the coach's own team and the map in the notes", () => {
  const shared = publicLink({ title: "", status: "In progress", blocks: [
    { id: "c", kind: "text", text: "Closed it out 11-13" },
    { id: "e", kind: "text", text: "North holds B on Ascent with two" },
    { id: "f", kind: "text", text: "Southpaw stance" },
  ] }, match);
  if (shared.kind !== "ready") throw new Error("Expected a link");
  expect(shared.notesLeftOut).toBe(1);
  expect(sharedLines(shared.link)).toEqual([["h1", "Evaluation"], ["p", "North holds B on Ascent with two"], ["p", "Southpaw stance"]]);
});

it("refuses a link over the limit", () => {
  const shared = publicLink({ title: "Notes", status: "In progress", blocks: [{ id: "a", kind: "text", text: "夏".repeat(4000) }] }, match);
  expect(shared).toEqual({ kind: "too_long" });
  expect(linkLimit).toBe(32_000);
});

it("words the notice in a few words", () => {
  expect(copiedWords({ notesLeftOut: 0, titleLeftOut: false })).toBe("Link copied");
  expect(copiedWords({ notesLeftOut: 1, titleLeftOut: false })).toBe("Link copied, 1 note left out");
  expect(copiedWords({ notesLeftOut: 0, titleLeftOut: true })).toBe("Link copied, title left out");
});

it("treats both teams as the other team when the coach's team is not known", () => {
  const unknown = sharedMatch(game, "North vs South - Ascent, 1 Jan 2030", null);
  expect(namesMatch("North retakes", unknown)).toBe(true);
  expect(namesMatch("North retakes", match)).toBe(false);
  expect(namesMatch("Ascent retakes", unknown)).toBe(false);
});

it("reads a start time without a zone as UTC, whatever the coach's own time zone", () => {
  for (const zone of ["America/Los_Angeles", "Pacific/Auckland"]) {
    vi.stubEnv("TZ", zone);
    for (const time of ["2030-01-01T02:00:00", "2030-01-01T22:00:00"]) {
      expect(sharedMatch({ ...game, started_at: time }, "", null).day).toBe("2030-01-01");
    }
  }
  vi.unstubAllEnvs();
});

it("names only the parts of the match that are known", () => {
  const sparse = sharedMatch({ ...game, started_at: null, teams: [{ ...game.teams[0], rounds_won: null },
    { ...game.teams[1], name: null }] }, "North vs Unknown team - Ascent", "north");
  expect(sparse).toEqual({ title: "North vs Unknown team - Ascent", names: [], day: null, score: null });
  expect(namesMatch("North vs Unknown team - Ascent", sparse)).toBe(true);
  expect(namesMatch("Week 3 at 13-11", sparse)).toBe(false);
});

// Another invented game: the coach's team Cloud9 beat KRÜ Esports 13-9 on 3 Sep 2026.
const kru = sharedMatch({ ...game, started_at: "2026-09-03T18:00:00Z", teams: [
  { id: "c9", name: "Cloud9", rounds_won: 13, missing: {} },
  { id: "kru", name: "KRÜ Esports", rounds_won: 9, missing: {} },
] }, "Cloud9 vs KRÜ Esports - Ascent, 3 Sept 2026", "c9");

it.each([
  ["as one character", "KRÜ Esports play deep"],
  ["as two characters", "KRÜ Esports play deep".normalize("NFD")],
  ["with its accent left off", "kru esports play deep"],
  ["with a hidden character", "KR\u00adÜ Esports play deep"],
  ["with a non-breaking space", "KRÜ\u00a0Esports play deep"],
])("knows the other team's name written %s", (_, note) => {
  expect(namesMatch(note, kru)).toBe(true);
  expect(namesMatch(note, { ...kru, names: [kru.names[0].normalize("NFD")] })).toBe(true);
});

it.each([
  "Final score 13\u20119", "Lost 9\u201413", "13 \u2013 9", "13\u22129", "13 : 9", "Won 13 to 9", "13\u00a0-\u00a09",
  "９-１３", "Score 13\u201309", "13-09", "Result 13/9", "13/9", "13 / 9 on Ascent", "9/13", "Won 13 rounds to 9",
])("knows the final score in %j", note => {
  expect(namesMatch(note, kru)).toBe(true);
});

it.each([
  "3 Sep 2026", "03 September 2026", "03 Sept 2026", "Review 03 Sep 2026", "3 Sept. 2026", "3rd of September",
  "3rd September '26", "September 3rd", "Sep 3, 2026", "sept 03 2026", "3-Sep-2026", "3\u00a0Sep\u00a02026",
  "2026-09-03", "2026/9/3", "03/09/2026", "3.9.26", "9/3/2026", "2026\u201109\u201103",
  "Match day: 03 / 09 / 2026", "2026 / 09 / 03", "03 09 2026", "September the 3rd, 2026", "on the 3rd of Sept",
  "3 Sep 1800 scrim", "Sep 3 1800", "3 Sep 18:00", "03/09", "09/03", "On 9/3", "date: 3/9", "scrim 3/9 went badly", "3/9", "Hold 3/9 angles",
])("knows the match day in %j", note => {
  expect(namesMatch(note, kru)).toBe(true);
});

it.each([
  "hold 3 smokes", "2-1 after the plant", "Watch A", "September plans", "Cloud9 plays safe", "Ascent mid",
  "3 September 2025", "4 Sep 2026", "Sepia smokes 3", "3 marches", "13-8", "13 smokes, 9 flashes", "3/9 rounds",
  "Kruger holds B", "13/9 rounds", "9/13 retakes", "Won 13/9 first bloods", "9/13 of the rounds", "3/9 of our smokes",
  "03/09/2025", "03 09 2025", "3 Sep 2025", "4/9", "3/9 retakes", "13/8", "3 Sep 2030 18:00", "13/90 rounds",
])("lets %j through", note => {
  expect(namesMatch(note, kru)).toBe(false);
});

// The hunt's own notes, for a game played on 24 Aug 2026 that ended 13-9.
it.each(["24 / 08 / 2026", "August the 24th, 2026", "24 Aug 1800", "13\u201309", "Result 13/9"])(
  "knows the match in %j", note => {
    expect(namesMatch(note, { ...kru, day: "2026-08-24" })).toBe(true);
  },
);

// The same game, played on 2 May: "may" is also a word coaches use in their notes.
const inMay = { ...kru, title: "Cloud9 vs KRÜ Esports - Ascent, 2 May 2026", day: "2026-05-02" };

it.each([
  "They may 2-stack B on eco", "May 2-stack B", "Round 2 may be a force buy", "they may 2 stack B", "Round 2 may not",
])("does not take %j for the match day", note => {
  expect(namesMatch(note, inMay)).toBe(false);
});

it.each([
  "2 May", "2 may", "May 2", "may 2", "May 2nd", "2nd of may", "may 2, 2026", "Played 2 may on Ascent",
  "on may 2 they lost", "The 2 may game", "Lost on 2 may again", "2 May was rough", "Round 2 May 2", "may 2-may 5",
  "scrim 2 may and 4 may", "lost may 2 in Paris", "They may rush, as on 2 May",
  "Lost may 2 again", "lost may 2 badly", "Scrim may 2 went badly", "scrim 2 may went badly", "lost 2 may cheaply",
  "Bootcamp may 2-june 5", "Lost 2 may play too slow", "On 2 may not good", "Game may 2 stack notes, 2 May",
])("still knows the match day in %j", note => {
  expect(namesMatch(note, inMay)).toBe(true);
});

it("keeps the empty first cell of a pasted table", () => {
  const shared = publicLink({ title: "", status: "In progress", blocks: [
    { id: "a", kind: "text", text: "\n\tA\tB\n\t1\t2\n\n" },
  ] }, match);
  expect(shared.kind === "ready" && sharedLines(shared.link)).toEqual([["h1", "Evaluation"], ["p", "\tA\tB\n\t1\t2"]]);
});
