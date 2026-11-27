import { beforeEach, describe, expect, it } from "vitest";
import {
  addItems,
  expectValidBoard,
  items,
  note,
  selected,
  token,
  undoSteps,
} from "@/board/drawing/testUtils";
import { getBoardPersistence } from "@/board/persistence/persistence";
import { validateBoardDoc } from "@/contract/validate";
import { getMapByName } from "@/maps";
import { getRoundIndex, playerStateAt } from "@/playback/engine";
import { matchWith } from "@/playback/testing/syntheticMatch";
import { useAppStore } from "@/store";
import { copyAvailability, copyMomentToBoard, describeCopy, planMomentCopy } from "./copyMoment";
import { useNotesStore } from "./notesStore";
import { board, resetNotesWorld, SAMPLE, seekTo } from "./testSupport";

const state = () => useAppStore.getState();
const reasonOf = (availability: ReturnType<typeof copyAvailability>) =>
  availability.ok ? "" : availability.reason;

beforeEach(() => resetNotesWorld());

describe("planMomentCopy", () => {
  it("copies the players whose position is known, skipping unknown and dead ones (round 2 at 0:55)", () => {
    // Round 2: player_a5 has a gap from 50 s to 62 s; player_a3 died at 41 s and player_b4 at 39 s.
    const plan = planMomentCopy(SAMPLE, 1, 55_000)!;
    expect(plan.roundNumber).toBe(2);
    expect(plan.skipped).toEqual({ unknown: 1, dead: 2, not_tracked: 0 });
    expect(plan.tokens).toHaveLength(7);
    const agents = plan.tokens.map((t) => t.agent.name);
    expect(agents).not.toContain("Killjoy"); // player_a5
    expect(agents).not.toContain("Jett"); // player_a3
    expect(agents).not.toContain("Cypher"); // player_b4
  });

  it("puts each token at the player's game position, on the side that team plays in that round", () => {
    const plan = planMomentCopy(SAMPLE, 1, 30_000)!;
    const round = getRoundIndex(SAMPLE, 1)!;
    expect(plan.tokens).toHaveLength(10);
    SAMPLE.players.forEach((player, i) => {
      const at = playerStateAt(round, player.id, 30_000).position!;
      expect(plan.tokens[i]).toMatchObject({
        x: at.x,
        y: at.y,
        // Team Alpha attacks in the sample's round 2.
        side: player.team_id === "team_alpha" ? "attack" : "defense",
        agent: { name: player.agent!.name },
        token_type: "agent",
        pin: null,
      });
    });
  });

  it("skips a player that died as dead (round 1 at 0:40: player_b2 died at 33 s, player_b3 at 37 s)", () => {
    const plan = planMomentCopy(SAMPLE, 0, 40_000)!;
    expect(plan.skipped).toEqual({ unknown: 0, dead: 2, not_tracked: 0 });
    expect(plan.tokens).toHaveLength(8);
  });

  it("skips a player the round has no track for as not tracked", () => {
    const match = structuredClone(SAMPLE);
    match.rounds[1]!.tracks = match.rounds[1]!.tracks.filter((t) => t.player_id !== "player_a1");
    const plan = planMomentCopy(match, 1, 30_000)!;
    expect(plan.skipped).toEqual({ unknown: 0, dead: 0, not_tracked: 1 });
    expect(plan.tokens).toHaveLength(9);
    expect(describeCopy(plan)).toBe(
      "Copied 9 player positions from round 2, 0:30 (1 skipped: 1 not tracked).",
    );
  });

  it("gives an unknown agent a token a person can still read", () => {
    const match = structuredClone(SAMPLE);
    match.players[0].agent = null;
    const plan = planMomentCopy(match, 1, 1000)!;
    expect(plan.tokens[0]!.agent).toEqual({ id: null, name: "Unknown agent" });
  });

  it("is null for a round that does not exist", () => {
    expect(planMomentCopy(SAMPLE, 7, 0)).toBeNull();
  });

  it("says what it did, including what it left out", () => {
    expect(describeCopy(planMomentCopy(SAMPLE, 1, 55_000)!)).toBe(
      "Copied 7 player positions from round 2, 0:55 (3 skipped: 1 position unknown, 2 dead).",
    );
    expect(describeCopy(planMomentCopy(SAMPLE, 1, 30_000)!)).toBe(
      "Copied 10 player positions from round 2, 0:30.",
    );
    const none = planMomentCopy(matchWith({}), 0, 5000)!; // a round with no tracks at all
    expect(describeCopy(none)).toBe(
      "No player position is known at round 1, 0:05, so nothing was copied (2 skipped: 2 not tracked).",
    );
  });
});

describe("copying to this board", () => {
  beforeEach(() => seekTo(1, 55_000));

  it("adds the tokens as one undo step, selected, unpinned, and the board stays schema-valid", () => {
    expect(copyMomentToBoard("here")).toBe(
      "Copied 7 player positions from round 2, 0:55 (3 skipped: 1 position unknown, 2 dead).",
    );
    expect(items()).toHaveLength(7);
    expect(items().every((item) => item.kind === "token" && item.pin === null)).toBe(true);
    expect(selected()).toEqual(items().map((item) => item.id));
    expect(undoSteps()).toBe(1);
    expect(validateBoardDoc(board()).ok).toBe(true);
    expect(useNotesStore.getState().copyReport?.text).toContain("Copied 7");
    state().undoBoard();
    expect(items()).toHaveLength(0);
  });

  it("names the match on the board when it names none, and leaves another one alone", () => {
    copyMomentToBoard("here");
    expect(board().match_ref).toEqual({ match_id: "synthetic-ascent-001", source_kind: "synthetic" });
    state().setBoardMatchRef({ match_id: "elsewhere", source_kind: "vrf" });
    copyMomentToBoard("here");
    expect(board().match_ref?.match_id).toBe("elsewhere");
  });

  it("copies nothing and changes nothing when no position is known", () => {
    state().setMatch(matchWith({}));
    const report = copyMomentToBoard("here");
    expect(report).toContain("nothing was copied");
    expect(items()).toHaveLength(0);
    expect(undoSteps()).toBe(0);
  });

  it("copies one instant only: the tokens carry no track, event, time or player name", () => {
    copyMomentToBoard("here");
    const keys = new Set(items().flatMap((item) => Object.keys(item)));
    expect([...keys].sort()).toEqual(
      ["ability", "agent", "id", "kind", "pin", "rotation_deg", "side", "token_type", "x", "y"].sort(),
    );
    const names = SAMPLE.players.map((p) => p.name);
    expect(JSON.stringify(board())).not.toMatch(new RegExp(names.join("|")));
  });
});

describe("copying into a new board", () => {
  beforeEach(() => {
    seekTo(1, 30_000);
    addItems(note("mine", 1, 1), token("t", 2, 2));
    useAppStore.setState({ boardPast: [] });
  });

  it("saves the board that is open, then opens a new one on the match's map with the tokens", () => {
    const stopPersistence = getBoardPersistence().start(); // autosave, as the app runs it
    state().addBoardItems([note("late", 3, 3)]);
    useAppStore.setState({ boardPast: [] });
    const before = board();
    expect(copyMomentToBoard("new")).toContain("Copied 10 player positions");
    expect(board().id).not.toBe(before.id);
    expect(board().items).toHaveLength(10);
    expect(board().name).toBe("Round 2 - 0:30");
    expect(board().map).toEqual(before.map);
    expect(board().match_ref).toEqual({ match_id: "synthetic-ascent-001", source_kind: "synthetic" });
    expect(undoSteps()).toBe(1);
    expect(validateBoardDoc(board()).ok).toBe(true);
    // The old board is in storage, untouched.
    const saved = getBoardPersistence().listBoards();
    expect(saved.map((summary) => summary.id)).toContain(before.id);
    stopPersistence();
  });

  it("opens the new board on the match's map when the open board is on another", () => {
    useAppStore.getState().setBoardMap(getMapByName("Bind")!);
    const available = copyAvailability(state());
    expect(available).toMatchObject({ ok: true, canCopyHere: false, needsChoice: true });
    expect(copyMomentToBoard("here")).toBeNull(); // would put Ascent positions on Bind
    expect(items()).toHaveLength(2);
    copyMomentToBoard("new");
    expect(board().map.name).toBe("Ascent");
    expect(board().items).toHaveLength(10);
  });
});

describe("what the button may do", () => {
  it("asks nothing of an empty board on the match's map, and asks when the board has items", () => {
    expect(copyAvailability(state())).toMatchObject({ ok: true, needsChoice: false, canCopyHere: true });
    addItems(note("n", 1, 1));
    expect(copyAvailability(state())).toMatchObject({ ok: true, needsChoice: true, canCopyHere: true });
  });

  it("explains itself without a match, or with a match on a map the app does not know", () => {
    state().clearMatch();
    expect(reasonOf(copyAvailability(state()))).toContain("Load a match");
    expect(copyMomentToBoard("here")).toBeNull();
    const odd = structuredClone(SAMPLE);
    odd.match.map = { id: null, name: "Nowhere" };
    state().setMatch(odd);
    expect(reasonOf(copyAvailability(state()))).toContain("Nowhere");
  });
});

it("a schema-valid board results whatever the moment", () => {
  for (const [round, t] of [
    [0, 0],
    [1, 50_000],
    [1, 96_000],
    [2, 61_000],
  ] as const) {
    resetNotesWorld();
    seekTo(round, t);
    copyMomentToBoard("here");
    expectValidBoard();
  }
});
