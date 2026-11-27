import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import sample from "@fixtures/match-timeline.sample.json";
import type { MatchTimeline } from "@/contract/match-timeline";
import { useAppStore } from "@/store";
import { playbackClock } from "../clock/playbackClock";
import { matchWith } from "../testing/syntheticMatch";
import { TimelineStrip } from "./TimelineStrip";
import { summariseRound, teamShortName } from "./roundSummary";

const fixture = sample as unknown as MatchTimeline;
const state = () => useAppStore.getState();
const time = () => screen.getByTestId("playback-time");

beforeEach(() => {
  playbackClock.pause();
  useAppStore.setState(useAppStore.getInitialState(), true);
  state().setMatch(fixture);
});
afterEach(() => vi.unstubAllGlobals());

/** The scrubber's rail is 1000 px wide at x = 0 in jsdom, so a clientX is a thousandth of the round. */
function stubRail() {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const wide = (this as HTMLElement).className.includes("rail");
    return {
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: wide ? 1000 : 0,
      bottom: 0,
      width: wide ? 1000 : 0,
      height: 0,
      toJSON: () => ({}),
    };
  });
}

describe("empty states", () => {
  it("shows a clear message with no match", () => {
    useAppStore.setState(useAppStore.getInitialState(), true);
    render(<TimelineStrip />);
    expect(screen.getByTestId("timeline-empty")).toHaveTextContent("No match loaded");
    expect(screen.getByRole("region", { name: "Timeline" })).toBeInTheDocument();
  });

  it("explains a failed load", () => {
    useAppStore.setState(useAppStore.getInitialState(), true);
    state().failMatchLoad(["rounds/0: bad"]);
    render(<TimelineStrip />);
    expect(screen.getByTestId("timeline-empty")).toHaveTextContent("rounds/0: bad");
  });

  it("handles a match with zero rounds", () => {
    state().setMatch({ ...fixture, rounds: [] });
    render(<TimelineStrip />);
    expect(screen.getByTestId("timeline-empty")).toHaveTextContent("No rounds");
  });

  it("handles a round with no tracks and a null duration", () => {
    state().setMatch(matchWith({ duration_ms: null }));
    render(<TimelineStrip />);
    expect(screen.getByTestId("no-tracks-note")).toBeInTheDocument();
    expect(screen.getByTestId("playback-duration")).toHaveTextContent("0:00.0");
  });
});

describe("round picker", () => {
  it("lists every round with its number, the attacker, and the plain facts in the name", () => {
    render(<TimelineStrip />);
    const rounds = within(screen.getByRole("group", { name: "Rounds" })).getAllByRole("button");
    expect(rounds).toHaveLength(3);
    expect(rounds[0]).toHaveAccessibleName(
      "Round 1, Team Alpha attacked, Team Alpha won (spike detonated), score ALP 1 - BET 0",
    );
    expect(rounds[1]).toHaveAccessibleName(
      "Round 2, Team Alpha attacked, Team Beta won (spike defused), score ALP 1 - BET 1",
    );
    expect(rounds[0]).toHaveAttribute("aria-current", "true");
    expect(rounds[0]).toHaveTextContent("1ALP");
  });

  it("switches round on click, resets the time, and moves the highlight and the score", async () => {
    const user = userEvent.setup();
    render(<TimelineStrip />);
    act(() => state().seek(0, 30_000));
    await user.click(screen.getByRole("button", { name: /^Round 2,/ }));
    expect(state()).toMatchObject({ roundIndex: 1, tMs: 0 });
    expect(screen.getByRole("button", { name: /^Round 2,/ })).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("button", { name: /^Round 1,/ })).not.toHaveAttribute("aria-current");
    expect(screen.getByTestId("playback-score")).toHaveTextContent("ALP 1 - BET 1");
    expect(screen.getByTestId("playback-duration")).toHaveTextContent("1:36.0");
  });

  it("has previous / next round buttons that stop at the ends", async () => {
    const user = userEvent.setup();
    render(<TimelineStrip />);
    expect(screen.getByRole("button", { name: "Previous round" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Next round" }));
    await user.click(screen.getByRole("button", { name: "Next round" }));
    expect(state().roundIndex).toBe(2);
    expect(screen.getByRole("button", { name: "Next round" })).toBeDisabled();
  });

  it("summarises a round without implying a cause", () => {
    const s = summariseRound(fixture, 1)!;
    expect(s).toMatchObject({ winnerName: "Team Beta", winnerSide: "defender", endReason: "spike defused" });
    expect(teamShortName("Team Alpha")).toBe("ALP");
    expect(teamShortName("Cloud9")).toBe("CLO");
    expect(teamShortName("")).toBe("?");
  });
});

describe("transport", () => {
  it("plays and pauses from the button, and picks a speed", async () => {
    const user = userEvent.setup();
    render(<TimelineStrip />);
    await user.click(screen.getByRole("button", { name: "Play" }));
    expect(state().playing).toBe(true);
    expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Pause" }));
    expect(state().playing).toBe(false);
    await user.click(screen.getByRole("radio", { name: "4x" }));
    expect(state().speed).toBe(4);
    expect(screen.getByRole("radio", { name: "4x" })).toBeChecked();
  });

  it("steps 1 s, and 5 s with Shift", () => {
    render(<TimelineStrip />);
    fireEvent.click(screen.getByRole("button", { name: "Forward 1 second" }));
    expect(state().tMs).toBe(1000);
    fireEvent.click(screen.getByRole("button", { name: "Forward 1 second" }), { shiftKey: true });
    expect(state().tMs).toBe(6000);
    fireEvent.click(screen.getByRole("button", { name: "Back 1 second" }));
    expect(state().tMs).toBe(5000);
  });

  it("shows the time as m:ss.s and follows the clock", () => {
    render(<TimelineStrip />);
    expect(time()).toHaveTextContent("0:00.0");
    act(() => state().seek(0, 61_250));
    expect(time()).toHaveTextContent("1:01.3");
    expect(screen.getByTestId("playback-duration")).toHaveTextContent("1:28.0");
  });

  it("offers 'Next round' at the end and does not move on by itself", () => {
    render(<TimelineStrip />);
    const offer = screen.getByTestId("next-round-offer");
    expect(offer).toHaveStyle({ visibility: "hidden" });
    act(() => state().seek(0, 88_000));
    expect(offer).toHaveStyle({ visibility: "visible" });
    expect(state().roundIndex).toBe(0);
    fireEvent.click(offer);
    expect(state().roundIndex).toBe(1);
  });
});

describe("scrubber", () => {
  it("seeks by pointer: click, drag with capture, release", () => {
    stubRail();
    const setCapture = vi.fn();
    const releaseCapture = vi.fn();
    render(<TimelineStrip />);
    const scrubber = screen.getByTestId("scrubber");
    scrubber.setPointerCapture = setCapture;
    scrubber.releasePointerCapture = releaseCapture;

    fireEvent.pointerDown(scrubber, { clientX: 250, pointerId: 1, button: 0 });
    expect(setCapture).toHaveBeenCalledWith(1);
    expect(state().tMs).toBe(22_000); // 25 % of 88 s
    fireEvent.pointerMove(scrubber, { clientX: 500, pointerId: 1 });
    expect(state().tMs).toBe(44_000);
    fireEvent.pointerMove(scrubber, { clientX: 5000, pointerId: 1 }); // outside: clamped to the end
    expect(state().tMs).toBe(88_000);
    fireEvent.pointerMove(scrubber, { clientX: -50, pointerId: 1 });
    expect(state().tMs).toBe(0);
    fireEvent.pointerUp(scrubber, { clientX: -50, pointerId: 1 });
    expect(releaseCapture).toHaveBeenCalled();
    fireEvent.pointerMove(scrubber, { clientX: 900, pointerId: 1 }); // after release: only a hover
    expect(state().tMs).toBe(0);
    expect(time()).toHaveTextContent("0:00.0");
  });

  it("pauses while dragging and resumes after if it was playing", () => {
    stubRail();
    render(<TimelineStrip />);
    const scrubber = screen.getByTestId("scrubber");
    scrubber.setPointerCapture = vi.fn();
    scrubber.releasePointerCapture = vi.fn();
    act(() => state().play());
    fireEvent.pointerDown(scrubber, { clientX: 100, pointerId: 2, button: 0 });
    expect(state().playing).toBe(false);
    fireEvent.pointerUp(scrubber, { clientX: 100, pointerId: 2 });
    expect(state().playing).toBe(true);
  });

  it("is a slider that follows the keyboard (arrows 1 s, Shift 5 s, Home / End)", async () => {
    const user = userEvent.setup();
    render(<TimelineStrip />);
    const slider = screen.getByRole("slider", { name: "Round time" });
    slider.focus();
    expect(slider).toHaveAttribute("aria-valuemax", "88000");
    await user.keyboard("{ArrowRight}");
    expect(state().tMs).toBe(1000);
    await user.keyboard("{Shift>}{ArrowRight}{/Shift}");
    expect(state().tMs).toBe(6000);
    await user.keyboard("{ArrowLeft}");
    expect(state().tMs).toBe(5000);
    expect(slider).toHaveAttribute("aria-valuenow", "5000");
    expect(slider).toHaveAttribute("aria-valuetext", "0:05.0");
    await user.keyboard("{End}");
    expect(state().tMs).toBe(88_000);
    await user.keyboard("{Home}");
    expect(state().tMs).toBe(0);
  });

  it("draws one tick per event with its type, and a null-position cast is marked", () => {
    render(<TimelineStrip />);
    const ticks = screen.getByTestId("scrubber").querySelectorAll("[data-event-type]");
    expect(ticks).toHaveLength(13);
    act(() => state().goToRound(2));
    const round3 = screen.getByTestId("scrubber").querySelectorAll("[data-event-type]");
    const unavailable = [...round3].filter((tick) =>
      tick.getAttribute("aria-label")?.includes("position unavailable"),
    );
    expect(unavailable).toHaveLength(1);
    expect(unavailable[0]).toHaveAttribute("aria-label", expect.stringContaining("0:41.0"));
    expect(unavailable[0]).toHaveAttribute("data-event-type", "ability_cast");
  });

  it("jumps to an event when its tick is clicked, and shows what it is on hover", () => {
    render(<TimelineStrip />);
    const tick = screen.getByRole("button", { name: /Spike planted at A/ });
    fireEvent.pointerEnter(tick);
    expect(screen.getByRole("tooltip")).toHaveTextContent("0:48.0");
    expect(screen.getByRole("tooltip")).toHaveTextContent("Spike planted at A");
    fireEvent.click(tick);
    expect(state().tMs).toBe(48_000);
    fireEvent.pointerLeave(tick);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("shows a hover time preview over the track", () => {
    stubRail();
    render(<TimelineStrip />);
    fireEvent.pointerMove(screen.getByTestId("scrubber"), { clientX: 500, pointerId: 1 });
    expect(screen.getByRole("tooltip")).toHaveTextContent("0:44.0");
  });
});

describe("keyboard", () => {
  it("Space toggles play only on a press and release with no pointer drag between", () => {
    render(<TimelineStrip />);
    fireEvent.keyDown(window, { key: " " });
    fireEvent.keyUp(window, { key: " " });
    expect(state().playing).toBe(true);
    fireEvent.keyDown(window, { key: " " });
    fireEvent.pointerDown(window, { pointerId: 1 }); // the stage's space + drag pan
    fireEvent.keyUp(window, { key: " " });
    expect(state().playing).toBe(true);
    fireEvent.keyDown(window, { key: " " });
    fireEvent.keyUp(window, { key: " " });
    expect(state().playing).toBe(false);
  });

  it("Space on a focused button leaves it to the button (no double toggle)", async () => {
    const user = userEvent.setup();
    render(<TimelineStrip />);
    screen.getByTestId("play-toggle").focus();
    await user.keyboard(" ");
    expect(state().playing).toBe(true);
  });

  it("steps with the arrow keys and moves between events and rounds", () => {
    render(<TimelineStrip />);
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(state().tMs).toBe(1000);
    fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });
    expect(state().tMs).toBe(6000);
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(state().tMs).toBe(5000);
    fireEvent.keyDown(window, { key: "." });
    expect(state().tMs).toBe(9000);
    fireEvent.keyDown(window, { key: "." });
    expect(state().tMs).toBe(11_000);
    fireEvent.keyDown(window, { key: "," });
    expect(state().tMs).toBe(9000);
    fireEvent.keyDown(window, { key: "]" });
    expect(state()).toMatchObject({ roundIndex: 1, tMs: 0 });
    fireEvent.keyDown(window, { key: "[" });
    expect(state().roundIndex).toBe(0);
  });

  it("ignores keys while typing, with modifiers, and the tool letters", () => {
    render(
      <>
        <input aria-label="note" />
        <TimelineStrip />
      </>,
    );
    const input = screen.getByLabelText("note");
    input.focus();
    fireEvent.keyDown(input, { key: "ArrowRight" });
    fireEvent.keyDown(input, { key: "]" });
    fireEvent.keyDown(input, { key: " " });
    fireEvent.keyUp(input, { key: " " });
    expect(state()).toMatchObject({ tMs: 0, roundIndex: 0, playing: false });
    fireEvent.keyDown(window, { key: "ArrowRight", ctrlKey: true });
    fireEvent.keyDown(window, { key: "]", metaKey: true });
    for (const key of ["v", "t", "a", "l", "p", "r", "c", "n", "e"]) fireEvent.keyDown(window, { key });
    expect(state()).toMatchObject({ tMs: 0, roundIndex: 0, playing: false });
  });

  it("leaves the arrow keys to the board while it has focus", () => {
    render(
      <>
        <div data-testid="board-stage" tabIndex={0} />
        <TimelineStrip />
      </>,
    );
    screen.getByTestId("board-stage").focus();
    fireEvent.keyDown(screen.getByTestId("board-stage"), { key: "ArrowRight" });
    expect(state().tMs).toBe(0);
  });

  it("does nothing without a match", () => {
    useAppStore.setState(useAppStore.getInitialState(), true);
    render(<TimelineStrip />);
    fireEvent.keyDown(window, { key: " " });
    fireEvent.keyUp(window, { key: " " });
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(state()).toMatchObject({ tMs: 0, playing: false });
  });
});
