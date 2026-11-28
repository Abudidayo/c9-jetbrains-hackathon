import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import {
  addItems,
  drawing,
  expectValidBoard,
  items,
  note,
  selected,
  token,
  undoSteps,
} from "@/board/drawing/testUtils";
import { getRoundIndex } from "@/playback/engine";
import { scrubberMarkerSlots } from "@/playback/TimelineStrip/scrubberSlots";
import { useAppStore } from "@/store";
import { NotesBoardChrome } from "./NotesBoardChrome";
import { useNotesStore } from "./notesStore";
import pinMarkers from "./pinMarkers.scrubber";
import { bindBoard, gappyMatch, pin, resetNotesWorld, SAMPLE, seekTo } from "./testSupport";

const state = () => useAppStore.getState();
const pinOf = (id: string) => items().find((item) => item.id === id)!.pin;
const select = (...ids: string[]) => act(() => state().setSelectedItems(ids));

beforeEach(() => {
  resetNotesWorld();
  seekTo(1, 27_000);
  addItems(note("n", 1, 1), drawing("d", "arrow", [5000, -5000, 6000, -5000]), token("t", 9, 9));
});

describe("the pin bar", () => {
  it("appears only while items are selected", () => {
    render(<NotesBoardChrome />);
    expect(screen.queryByTestId("pin-bar")).toBeNull();
    select("n");
    expect(screen.getByTestId("pin-bar")).toBeInTheDocument();
    select();
    expect(screen.queryByTestId("pin-bar")).toBeNull();
  });

  it("pins the selection to this moment in one undo step and shows the moment", async () => {
    render(<NotesBoardChrome />);
    select("n", "d");
    const toggle = screen.getByTestId("pin-toggle");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(toggle);
    expect(pinOf("n")).toEqual({ round: 2, t_ms: 27_000, window_ms: 5000 });
    expect(pinOf("d")).toEqual(pinOf("n"));
    expect(undoSteps()).toBe(1);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("pin-moment")).toHaveTextContent("Round 2 - 0:27");
    expectValidBoard();
  });

  it("unpins on the second press, also one step", async () => {
    render(<NotesBoardChrome />);
    select("n");
    await userEvent.click(screen.getByTestId("pin-toggle"));
    await userEvent.click(screen.getByTestId("pin-toggle"));
    expect(pinOf("n")).toBeNull();
    expect(undoSteps()).toBe(2);
  });

  it("offers the window choices only for pinned items and applies them", async () => {
    render(<NotesBoardChrome />);
    select("n");
    expect(screen.queryByRole("radiogroup", { name: "Visible for" })).toBeNull();
    await userEvent.click(screen.getByTestId("pin-toggle"));
    const group = screen.getByRole("radiogroup", { name: "Visible for" });
    expect(within(group).getByRole("radio", { name: "5 s" })).toHaveAttribute("aria-checked", "true");
    await userEvent.click(within(group).getByRole("radio", { name: "2 s" }));
    expect(pinOf("n")?.window_ms).toBe(2000);
    await userEvent.click(within(group).getByRole("radio", { name: "10 s" }));
    expect(pinOf("n")?.window_ms).toBe(10_000);
    await userEvent.click(within(group).getByRole("radio", { name: "Whole round" }));
    expect(pinOf("n")?.window_ms).toBe(69_000);
    expect(within(group).getByRole("radio", { name: "Whole round" })).toHaveAttribute("aria-checked", "true");
    expect(within(group).getByRole("radio", { name: "10 s" })).toHaveAttribute("aria-checked", "false");
  });

  it("moves the pin to the moment on screen with 'Pin here'", async () => {
    render(<NotesBoardChrome />);
    select("n");
    await userEvent.click(screen.getByTestId("pin-toggle"));
    expect(screen.queryByTestId("pin-here")).toBeNull(); // already here
    act(() => seekTo(1, 30_000)); // still inside the window, so still selected
    await userEvent.click(screen.getByTestId("pin-here"));
    expect(pinOf("n")).toMatchObject({ t_ms: 30_000 });
  });

  it("says when the selection is pinned to several moments or only partly pinned", async () => {
    render(<NotesBoardChrome />);
    select("n");
    await userEvent.click(screen.getByTestId("pin-toggle"));
    act(() => seekTo(1, 29_000));
    select("n", "d");
    expect(screen.getByTestId("pin-toggle")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("pin-moment")).toHaveTextContent("Round 2 - 0:27");
    expect(screen.getByTestId("pin-moment")).toHaveTextContent("1 of 2 pinned");
  });

  it("cannot pin without a match, and says why", () => {
    render(<NotesBoardChrome />);
    select("n");
    act(() => state().clearMatch());
    expect(screen.getByTestId("pin-toggle")).toBeDisabled();
    expect(screen.getByTestId("pin-toggle")).toHaveAttribute(
      "title",
      expect.stringContaining("Load a match"),
    );
  });

  it("drops an item from the selection when its moment goes by", async () => {
    render(<NotesBoardChrome />);
    select("d");
    await userEvent.click(screen.getByTestId("pin-toggle"));
    act(() => seekTo(1, 40_000));
    expect(selected()).toEqual([]);
    expect(screen.queryByTestId("pin-bar")).toBeNull();
  });

  it("shows a pin badge on selected pinned items only", async () => {
    render(<NotesBoardChrome />);
    select("t", "n");
    expect(screen.queryAllByTestId("pin-badge")).toHaveLength(0);
    await userEvent.click(screen.getByTestId("pin-toggle"));
    expect(screen.getAllByTestId("pin-badge")).toHaveLength(2);
    expect(screen.getAllByTestId("pin-badge")[0]).toHaveAttribute("title", "Pinned: Round 2 - 0:27");
  });
});

describe("the moment bar", () => {
  it("is not there without a match", () => {
    act(() => state().clearMatch());
    render(<NotesBoardChrome />);
    expect(screen.queryByTestId("moment-bar")).toBeNull();
  });

  it("switches Pin new items on and off, off by default, and pins what is added while it is on", async () => {
    render(<NotesBoardChrome />);
    const toggle = screen.getByTestId("pin-new-items");
    expect(toggle).toHaveAttribute("aria-checked", "false");
    act(() => state().addBoardItems([note("before", 1, 1)]));
    expect(pinOf("before")).toBeNull();
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(useNotesStore.getState().pinNewItems).toBe(true);
    act(() => state().addBoardItems([note("after", 1, 1)]));
    expect(pinOf("after")).toEqual({ round: 2, t_ms: 27_000, window_ms: 5000 });
    await userEvent.click(toggle);
    act(() => state().addBoardItems([note("later", 1, 1)]));
    expect(pinOf("later")).toBeNull();
  });

  it("is disabled, with the reason, when this board's pins belong to another match", () => {
    bindBoard();
    addItems({ ...note("p", 1, 1), pin: pin(1, 0) });
    act(() => state().setMatch(gappyMatch()));
    render(<NotesBoardChrome />);
    expect(screen.getByTestId("pin-new-items")).toBeDisabled();
    expect(screen.getByTestId("pin-new-items")).toHaveAttribute(
      "title",
      expect.stringContaining("synthetic-ascent-001"),
    );
  });

  it("shows the result of a copy over the board until it is dismissed", async () => {
    render(<NotesBoardChrome />);
    expect(screen.queryByTestId("moment-report")).toBeNull();
    await userEvent.click(screen.getByTestId("copy-moment")); // the board has items: it asks where
    await userEvent.click(screen.getByTestId("copy-moment-here"));
    expect(screen.getByTestId("moment-report")).toHaveTextContent(
      "Copied 10 player positions from round 2, 0:27.",
    );
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByTestId("moment-report")).toBeNull();
  });

  it("offers copying the moment too", () => {
    render(<NotesBoardChrome />);
    expect(within(screen.getByTestId("moment-bar")).getByTestId("copy-moment")).toBeEnabled();
  });
});

describe("pin markers under the scrubber", () => {
  const round = () => getRoundIndex(SAMPLE, 1)!;
  const Markers = pinMarkers.Component;

  beforeEach(() => {
    bindBoard();
    addItems(
      { ...note("a", 1, 1, "Smoke"), pin: pin(2, 27_000) },
      { ...drawing("b", "arrow", [1, 1, 5, 5]), pin: pin(2, 27_000) },
      { ...token("c", 3, 3), pin: pin(2, 60_000) },
      { ...note("other", 1, 1, "Other round"), pin: pin(1, 5000) },
      note("free", 1, 1),
    );
  });

  it("registers itself under the scrubber", () => {
    expect(scrubberMarkerSlots.map((slot) => slot.id)).toContain("pinned-notes");
  });

  it("marks each pinned moment of the round on screen, grouping items at the same time", () => {
    render(<Markers match={SAMPLE} round={round()} />);
    const markers = screen.getAllByTestId("pin-marker");
    expect(markers.map((m) => m.dataset.tMs)).toEqual(["27000", "60000"]);
    expect(markers[0]).toHaveAttribute("aria-label", "2 pinned items at 0:27");
    expect(markers[1]).toHaveAttribute("aria-label", "Pinned Jett (attack) at 1:00");
    expect(markers[0]!.style.left).toBe(`${(27_000 / 96_000) * 100}%`);
  });

  it("jumps to the moment, paused, and selects what is pinned there", async () => {
    render(<Markers match={SAMPLE} round={round()} />);
    state().seek(1, 0, { play: true });
    await userEvent.click(screen.getAllByTestId("pin-marker")[0]!);
    expect(state()).toMatchObject({ roundIndex: 1, tMs: 27_000, playing: false });
    expect(selected()).toEqual(["a", "b"]);
  });

  it("shows nothing when the board's match is not the loaded one", () => {
    act(() => state().setMatch(gappyMatch()));
    render(<Markers match={gappyMatch()} round={getRoundIndex(gappyMatch(), 1)!} />);
    expect(screen.queryAllByTestId("pin-marker")).toHaveLength(0);
  });
});
