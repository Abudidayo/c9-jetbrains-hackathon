import { beforeEach, describe, expect, it } from "vitest";
import boardSample from "@fixtures/board-doc.sample.json";
import matchSample from "@fixtures/match-timeline.sample.json";
import type { BoardDoc } from "@/contract/board-doc";
import type { MatchTimeline } from "@/contract/match-timeline";
import { useAppStore } from "./index";

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
});

describe("matchSlice", () => {
  it("starts idle and empty", () => {
    expect(useAppStore.getState()).toMatchObject({ match: null, matchStatus: "idle", matchErrors: [] });
  });

  it("moves through loading to ready", () => {
    const { startMatchLoad, setMatch } = useAppStore.getState();
    startMatchLoad();
    expect(useAppStore.getState().matchStatus).toBe("loading");
    setMatch(matchSample as unknown as MatchTimeline);
    expect(useAppStore.getState()).toMatchObject({ matchStatus: "ready", matchErrors: [] });
    expect(useAppStore.getState().match?.match.map.name).toBe("Ascent");
  });

  it("keeps the reasons when a load fails and clears them on the next attempt", () => {
    const { failMatchLoad, startMatchLoad } = useAppStore.getState();
    failMatchLoad(["teams: missing"]);
    expect(useAppStore.getState()).toMatchObject({
      match: null,
      matchStatus: "error",
      matchErrors: ["teams: missing"],
    });
    startMatchLoad();
    expect(useAppStore.getState().matchErrors).toEqual([]);
  });
});

describe("boardSlice", () => {
  it("replaces the document", () => {
    const { synthetic: _synthetic, ...doc } = boardSample;
    useAppStore.getState().replaceBoard(doc as unknown as BoardDoc);
    expect(useAppStore.getState().board?.id).toBe("board-sample-001");
    useAppStore.getState().replaceBoard(null);
    expect(useAppStore.getState().board).toBeNull();
  });
});

describe("playbackSlice", () => {
  it("starts at round 1, t = 0, paused, 1x", () => {
    expect(useAppStore.getState()).toMatchObject({ round: 1, tMs: 0, playing: false, speed: 1 });
  });

  it("sets each field independently", () => {
    const state = useAppStore.getState();
    state.setRound(3);
    state.setTMs(1500);
    state.setPlaying(true);
    state.setSpeed(2);
    expect(useAppStore.getState()).toMatchObject({ round: 3, tMs: 1500, playing: true, speed: 2 });
  });
});

describe("toolSlice", () => {
  it("tracks the active tool", () => {
    useAppStore.getState().setActiveTool("draw");
    expect(useAppStore.getState().activeToolId).toBe("draw");
  });
});
