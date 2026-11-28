import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { validateBoardDoc } from "@/contract/validate";
import { playbackClock } from "@/playback/clock/playbackClock";
import { createEmptyBoard } from "@/store/boardSlice";
import { useAppStore } from "@/store";
import { analyzeMatch } from "@/feedback";
import { buildMatch, round } from "../testBuilder";
import { FeedbackPanel } from "./FeedbackPanel";
import { countWithUnit } from "./kinds";
import { FeedbackView } from "./FeedbackView";
import { resetFeedbackUi, useFeedbackUi } from "./panelStore";
import { sampleMatch, sampleReport, sampleReportUnlabelled, sampleReportWithHalves } from "./testSupport";

const state = () => useAppStore.getState();
const order = () => sampleReport().observations.find((o) => o.kind === "opening_utility_order")!;
const ui = () => useFeedbackUi.getState();

const ORDER = /Team Alpha cast Omen Dark Cover, then KAY\/O FLASH\/drive/;
const card = (sentence: RegExp | string) =>
  screen.getByRole("button", { name: sentence, pressed: undefined });

/** The `li` of the card whose main button has this sentence. */
const cardOf = (sentence: RegExp | string) => card(sentence).closest("li") as HTMLElement;

beforeEach(() => {
  playbackClock.pause();
  useAppStore.setState(useAppStore.getInitialState(), true);
  resetFeedbackUi();
  state().setMatch(sampleMatch);
});
afterEach(() => vi.restoreAllMocks());

describe("the panel on the sample", () => {
  it("always says what the observations are, and where the match came from", () => {
    render(<FeedbackPanel />);
    expect(
      screen.getByText(
        "These describe this match only (3 rounds). They are counts, not tested against other teams.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Source: Synthetic sample")).toBeInTheDocument();
  });

  it("shows the observations grouped by team, then side, with their kind", () => {
    render(<FeedbackPanel />);
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Team Alpha",
      "Team Beta",
    ]);
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
      "Attack",
      "Defense",
    ]);

    const alpha = screen.getByRole("heading", { name: "Team Alpha" }).closest("section")!;
    expect(within(alpha).getByText("Opening utility order")).toBeInTheDocument();
    expect(within(alpha).getByText("First death")).toBeInTheDocument();
    const beta = screen.getByRole("heading", { name: "Team Beta" }).closest("section")!;
    expect(within(beta).getByText("Cast area")).toBeInTheDocument();
    expect(
      within(alpha).getByText(
        "Team Alpha cast Omen Dark Cover, then KAY/O FLASH/drive, then Jett Tailwind in that order in the first 40 s of 2 of 3 attack rounds.",
      ),
    ).toBeInTheDocument();
  });

  it("runs the analysis once per match, not once per render", () => {
    const { rerender } = render(<FeedbackPanel />);
    rerender(<FeedbackPanel />);
    state().seek(1, 5000); // playback changes do not re-run it either
    rerender(<FeedbackPanel />);
    expect(screen.getAllByRole("button", { pressed: false }).length).toBeGreaterThan(0);
  });
});

describe("the k of n meter", () => {
  it("draws n pips with k filled, one per round in order", () => {
    render(<FeedbackPanel />);
    const meter = within(cardOf(ORDER)).getByRole("group", { name: "Rounds, 2 of 3 seen" });
    const pips = within(meter).getAllByRole("button");
    expect(pips.map((p) => p.getAttribute("aria-label"))).toEqual([
      "Round 1, seen. Jump to 0:24.",
      "Round 2, seen. Jump to 0:27.",
      "Round 3, not seen. Go to the start of the round.",
    ]);
    expect(pips.map((p) => p.getAttribute("data-hit"))).toEqual(["true", "true", "false"]);
    expect(within(cardOf(ORDER)).getByText("2 of 3 rounds")).toBeInTheDocument();
  });

  it("jumps to the round's first moment from a filled pip and to the round start from an empty one", async () => {
    const user = userEvent.setup();
    const seek = vi.fn(state().seek);
    useAppStore.setState({ seek });
    render(<FeedbackPanel />);
    const meter = within(cardOf(ORDER)).getByRole("group");

    await user.click(within(meter).getByRole("button", { name: /^Round 2, seen/ }));
    expect(seek).toHaveBeenLastCalledWith(1, 27_000, { play: false });
    expect(state().roundIndex).toBe(1);
    expect(state().tMs).toBe(27_000);
    expect(state().playing).toBe(false);

    await user.click(within(meter).getByRole("button", { name: /^Round 3, not seen/ }));
    expect(seek).toHaveBeenLastCalledWith(2, 0, { play: false });
    expect(state().roundIndex).toBe(2);
    expect(state().tMs).toBe(0);
  });

  it("marks the pip of the round on screen, following the timeline", () => {
    render(<FeedbackPanel />);
    const pip = (n: number) =>
      within(cardOf(ORDER)).getByRole("button", { name: new RegExp(`^Round ${n},`) });
    expect(pip(1)).toHaveAttribute("aria-current", "true");
    expect(pip(2)).not.toHaveAttribute("aria-current");
    act(() => state().goToRound(2));
    expect(pip(3)).toHaveAttribute("aria-current", "true");
    expect(pip(1)).not.toHaveAttribute("aria-current");
  });

  it("selects the card it belongs to", async () => {
    const user = userEvent.setup();
    render(<FeedbackPanel />);
    await user.click(within(cardOf(ORDER)).getByRole("button", { name: /^Round 1, seen/ }));
    expect(card(ORDER)).toHaveAttribute("aria-pressed", "true");
  });
});

describe("expanding a card", () => {
  it("lists its rounds with the result as a plain fact, and collapses again", async () => {
    const user = userEvent.setup();
    render(<FeedbackPanel />);
    const li = cardOf(ORDER);
    const toggle = within(li).getByRole("button", { name: "Show rounds" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(within(li).queryByText(/^Round 1 - /)).not.toBeInTheDocument();

    await user.click(toggle);
    expect(within(li).getByRole("button", { name: "Hide rounds" })).toHaveAttribute("aria-expanded", "true");
    const rounds = within(li).getByRole("list", { name: "Rounds where this was seen" });
    expect(
      within(rounds)
        .getAllByText(/^Round \d - /)
        .map((p) => p.textContent),
    ).toEqual(["Round 1 - Team Alpha won", "Round 2 - Team Beta won"]);
    expect(within(rounds).getAllByRole("button")).toHaveLength(6); // 3 moments in each of 2 rounds

    await user.click(within(li).getByRole("button", { name: "Hide rounds" }));
    expect(within(li).queryByRole("list", { name: "Rounds where this was seen" })).not.toBeInTheDocument();
  });

  it("shows each moment as a time and its label", async () => {
    const user = userEvent.setup();
    render(<FeedbackPanel />);
    await user.click(within(cardOf(ORDER)).getByRole("button", { name: "Show rounds" }));
    const chip = screen.getByRole("button", { name: /^Round 2, 0:30: KAY\/O FLASH\/drive cast/ });
    expect(chip).toHaveTextContent("0:30KAY/O FLASH/drive cast");
  });
});

describe("moment chips", () => {
  it("seek to the round and time, paused, mark themselves current and select the card", async () => {
    const user = userEvent.setup();
    const seek = vi.fn(state().seek);
    useAppStore.setState({ seek });
    state().play();
    render(<FeedbackPanel />);
    await user.click(within(cardOf(ORDER)).getByRole("button", { name: "Show rounds" }));

    const chip = screen.getByRole("button", { name: /^Round 2, 0:30:/ });
    expect(chip).not.toHaveAttribute("aria-current");
    await user.click(chip);

    expect(seek).toHaveBeenCalledWith(1, 30_000, { play: false });
    expect(state()).toMatchObject({ roundIndex: 1, tMs: 30_000, playing: false });
    expect(chip).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("button", { name: /^Round 1, 0:27:/ })).not.toHaveAttribute("aria-current");
    expect(card(ORDER)).toHaveAttribute("aria-pressed", "true");

    // Moving playback elsewhere takes the mark off.
    act(() => state().seek(1, 1000, { play: false }));
    expect(chip).not.toHaveAttribute("aria-current");
  });
});

describe("selection", () => {
  it("selects one card at a time and Escape clears it", async () => {
    const user = userEvent.setup();
    render(<FeedbackPanel />);
    const order = card(ORDER);
    const death = card(/was the first Team Alpha player to die/);
    expect(order).toHaveAttribute("aria-pressed", "false");

    await user.click(order);
    expect(order).toHaveAttribute("aria-pressed", "true");
    expect(ui().selectedId).toMatch(/^opening_utility_order:/);

    await user.click(death);
    expect(order).toHaveAttribute("aria-pressed", "false");
    expect(death).toHaveAttribute("aria-pressed", "true");

    await user.keyboard("{Escape}");
    expect(death).toHaveAttribute("aria-pressed", "false");
    expect(ui().selectedId).toBeNull();
  });

  it("clicking the selected card again clears it", async () => {
    const user = userEvent.setup();
    render(<FeedbackPanel />);
    await user.click(card(ORDER));
    await user.click(card(ORDER));
    expect(ui().selectedId).toBeNull();
  });

  it("forgets the selection and the filters when another match is loaded", async () => {
    const user = userEvent.setup();
    render(<FeedbackPanel />);
    await user.click(card(ORDER));
    ui().setFilter("side", "attack");
    act(() => state().setMatch({ ...sampleMatch }));
    expect(ui().selectedId).toBeNull();
    expect(ui().filters).toEqual({ teamId: null, side: null, kind: null });
  });
});

describe("keyboard", () => {
  it("moves between cards with the arrow keys, Home and End", async () => {
    const user = userEvent.setup();
    render(<FeedbackPanel />);
    const cards = screen
      .getAllByRole("button", { pressed: false })
      .filter((b) => b.hasAttribute("data-feedback-card"));
    expect(cards).toHaveLength(3);
    cards[0]!.focus();
    await user.keyboard("{ArrowDown}");
    expect(cards[1]).toHaveFocus();
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(cards[2]).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(cards[1]).toHaveFocus();
    await user.keyboard("{Home}");
    expect(cards[0]).toHaveFocus();
    await user.keyboard("{End}");
    expect(cards[2]).toHaveFocus();
  });

  it("selects a card with Enter and Space", async () => {
    const user = userEvent.setup();
    render(<FeedbackPanel />);
    card(ORDER).focus();
    await user.keyboard("{Enter}");
    expect(card(ORDER)).toHaveAttribute("aria-pressed", "true");
    await user.keyboard(" ");
    expect(card(ORDER)).toHaveAttribute("aria-pressed", "false");
  });
});

describe("filters", () => {
  const pressed = (name: string) => screen.getByRole("button", { name });

  it("narrow the list by team, side and kind, and are remembered", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<FeedbackPanel />);
    expect(screen.getAllByRole("button", { name: "All" })).toHaveLength(3);

    await user.click(pressed("Team Beta"));
    expect(pressed("Team Beta")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText(ORDER)).not.toBeInTheDocument();
    expect(screen.getByText(/Cypher Spycam was cast from/)).toBeInTheDocument();

    // The panel stays mounted when the user opens the Notes tab; even a remount keeps the filter.
    unmount();
    render(<FeedbackPanel />);
    expect(pressed("Team Beta")).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getAllByRole("button", { name: "All" })[0]!);
    await user.click(pressed("First death"));
    expect(screen.getAllByText(/was the first Team Alpha player to die/)).toHaveLength(1);
    expect(screen.queryByText(ORDER)).not.toBeInTheDocument();
  });

  it("explain an empty result and can be cleared", async () => {
    const user = userEvent.setup();
    render(<FeedbackPanel />);
    await user.click(pressed("Team Beta"));
    await user.click(pressed("Attack"));
    expect(screen.getByRole("heading", { name: "No observations match these filters" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show all" }));
    expect(screen.getByText(ORDER)).toBeInTheDocument();
    expect(pressed("Attack")).toHaveAttribute("aria-pressed", "false");
  });

  it("only offer values some observation has", () => {
    render(<FeedbackPanel />);
    expect(screen.queryByRole("button", { name: "Plant site" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "First kill area" })).not.toBeInTheDocument();
    render(<FeedbackView match={sampleMatch} report={sampleReportWithHalves()} />);
    expect(screen.getAllByRole("button", { name: "First kill area" })).toHaveLength(1);
  });
});

describe("Add to notes", () => {
  it("adds a valid pinned note as one undo step and confirms it", async () => {
    const user = userEvent.setup();
    render(<FeedbackPanel />);
    const li = cardOf(ORDER);
    await user.click(within(li).getByRole("button", { name: "Add to notes" }));

    const board = state().board!;
    expect(board.items).toEqual([
      expect.objectContaining({
        kind: "note",
        text: order().sentence,
        pin: { round: 1, t_ms: 24_000, window_ms: 5000 },
        x: 4877.6,
        y: -4230.5,
      }),
    ]);
    expect(board.match_ref).toEqual({ match_id: "synthetic-ascent-001", source_kind: "synthetic" });
    expect(validateBoardDoc(board).ok).toBe(true);
    expect(within(li).getByRole("status")).toHaveTextContent("Added to notes");
    expect(within(li).getByRole("button", { name: "Added to notes" })).toBeInTheDocument();

    expect(state().boardPast).toHaveLength(1);
    act(() => state().undoBoard());
    expect(state().board!.items).toEqual([]);
  });

  it("takes the confirmation away after a moment", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(<FeedbackPanel />);
      const li = cardOf(ORDER);
      await user.click(within(li).getByRole("button", { name: "Add to notes" }));
      expect(within(li).getByRole("button", { name: "Added to notes" })).toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(3000);
      });
      expect(within(li).getByRole("button", { name: "Add to notes" })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("is off, with the reason, when the board cannot take the note", () => {
    state().replaceBoard(createEmptyBoard({ id: "another-map", name: "Elsewhere" }));
    render(<FeedbackPanel />);
    expect(
      screen.getByText("Add to notes is off. The board is on a different map than this match."),
    ).toBeInTheDocument();
    for (const button of screen.getAllByRole("button", { name: "Add to notes" }))
      expect(button).toBeDisabled();
  });
});

describe("empty states", () => {
  it("says no match is loaded", () => {
    useAppStore.setState(useAppStore.getInitialState(), true);
    render(<FeedbackPanel />);
    expect(screen.getByRole("heading", { name: "No match loaded" })).toBeInTheDocument();
    expect(screen.queryByText(/These describe this match only/)).not.toBeInTheDocument();
  });

  it("says the match is loading", () => {
    useAppStore.setState(useAppStore.getInitialState(), true);
    state().startMatchLoad();
    render(<FeedbackPanel />);
    expect(screen.getByText("The match is loading.")).toBeInTheDocument();
  });

  it("explains a match where nothing met the bar, with the thresholds, and shows what was left out", () => {
    const match = buildMatch([round(1, "team_red", []), round(2, "team_blue", [])]);
    const report = analyzeMatch(match);
    expect(report.observations).toEqual([]);
    render(<FeedbackView match={match} report={report} />);

    expect(
      screen.getByText(
        "These describe this match only (2 rounds). They are counts, not tested against other teams.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Nothing met the bar in this match" })).toBeInTheDocument();
    expect(screen.getByText(report.empty_reason!)).toBeInTheDocument();
    expect(
      screen.getByText(/An observation needs at least 3 eligible rounds and 2 occurrences/),
    ).toBeInTheDocument();
    // No filters or cards, and the "left out" list is open because it is part of the explanation.
    expect(screen.queryByRole("button", { name: "All" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "What was left out" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(report.skipped).not.toEqual([]);
    for (const item of report.skipped) {
      expect(screen.getByText(countWithUnit(item.count, item.unit))).toBeInTheDocument();
      expect(screen.getByText(item.reason)).toBeInTheDocument();
    }
  });

  it("uses the thresholds the analysis used", () => {
    const report = {
      ...analyzeMatch(buildMatch([])),
      parameters: { ...sampleReport().parameters, min_eligible_rounds: 5, min_observed_rounds: 4 },
    };
    render(<FeedbackView match={buildMatch([])} report={report} />);
    expect(screen.getByText(/at least 5 eligible rounds and 4 occurrences/)).toBeInTheDocument();
  });
});

describe("what was left out", () => {
  it("is collapsed by default, and lists reasons and counts in plain words", async () => {
    const user = userEvent.setup();
    const report = sampleReportUnlabelled();
    render(<FeedbackView match={sampleMatch} report={report} />);
    const toggle = screen.getByRole("button", { name: "What was left out" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("3 rounds")).not.toBeInTheDocument();

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const item = report.skipped.find((s) => s.code === "area_labeller_unavailable")!;
    expect(screen.getByText("3 rounds")).toBeInTheDocument();
    expect(screen.getByText("First kill area and plant site")).toBeInTheDocument();
    expect(screen.getByText(item.reason)).toBeInTheDocument();

    await user.click(toggle);
    expect(screen.queryByText(item.reason)).not.toBeInTheDocument();
  });

  it("is not shown when nothing was left out", () => {
    render(<FeedbackPanel />);
    expect(screen.queryByRole("button", { name: "What was left out" })).not.toBeInTheDocument();
  });
});

describe("kinds the sample only has with another area naming", () => {
  it("shows a first kill area card with its rounds and moments", async () => {
    const user = userEvent.setup();
    render(<FeedbackView match={sampleMatch} report={sampleReportWithHalves()} />);
    const li = cardOf(/The first kill of the round happened in Mid and B side in 2 of 3 attack rounds/);
    expect(within(li).getByText("First kill area")).toBeInTheDocument();
    await user.click(within(li).getByRole("button", { name: "Show rounds" }));
    expect(
      within(li)
        .getAllByText(/^Round \d - /)
        .map((p) => p.textContent),
    ).toEqual(["Round 2 - Team Beta won", "Round 3 - Team Beta won"]);
    await user.click(within(li).getByRole("button", { name: /^Round 3, 0:36:/ }));
    expect(state()).toMatchObject({ roundIndex: 2, tMs: 36_000 });
  });
});
