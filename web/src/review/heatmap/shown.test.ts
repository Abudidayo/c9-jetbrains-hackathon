import { describe, expect, it } from "vitest";
import type { components } from "../../api/schema";
import { miniPictures, shownOf } from "./shown";

type HeatPlayer = components["schemas"]["HeatPlayer"];

// Invented players: a busy one over enough rounds and a thin one over two rounds.
const scope = (count: number) => ({ games: [], round_count: count });
const moments = (cells: [number, number, number][], rounds: number) => ({
  unit: "moments" as const,
  total: cells.reduce((sum, [, , count]) => sum + count, 0),
  unplaced: 0,
  cells: cells.map(([cell_x, cell_y, count]) => ({ cell_x, cell_y, count })),
  counted_over: scope(rounds),
  missing: {},
});
const player = (player_id: string, rounds: number, cells: [number, number, number][], positionRounds = rounds): HeatPlayer => ({
  player_id, team_id: "a", name: player_id, agent: null, counted_over: scope(rounds), missing: {},
  positions: moments(cells, positionRounds), kills: null, deaths: null,
});
const project = ({ x, y }: { x: number; y: number }) => ({ x: x / 10, y: y / 10 });

describe("miniPictures", () => {
  const busy = player("busy", 8, [[0, 0, 40], [1, 0, 20], [5, 5, 6]]);
  const steady = player("steady", 8, [[0, 0, 12], [2, 2, 12], [4, 4, 12]]);
  const thin = player("thin", 2, [[3, 3, 2]]);

  it("draws every full player on one scale, which a thin player does not lower", () => {
    const alone = miniPictures([busy, steady], "positions", 400, project, 40);
    const withThin = miniPictures([busy, steady, thin], "positions", 400, project, 40);
    expect(withThin[0].spots).toEqual(alone[0].spots);
    expect(withThin[1].spots).toEqual(alone[1].spots);
    expect(withThin.map((picture) => picture.thin)).toEqual([false, false, true]);
  });

  it("draws a thin player fainter than the shared scale would", () => {
    const [, , drawn] = miniPictures([busy, steady, thin], "positions", 400, project, 40);
    const [, , shared] = miniPictures([busy, steady, { ...thin, counted_over: scope(8), positions: moments([[3, 3, 30]], 8) }],
      "positions", 400, project, 40);
    expect(drawn.spots[0].o).toBeGreaterThan(0);
    expect(drawn.spots[0].o).toBeLessThan(shared.spots[0].o);
  });
});

it("judges a thin player by the rounds the layer shown was counted over, not the player's", () => {
  // Counted over 8 rounds in all, but positions only over 3 of them: the positions are thin.
  const few = player("few", 8, [[0, 0, 20], [1, 1, 20]], 3);
  expect(miniPictures([few], "positions", 400, project, 40)[0].thin).toBe(true);
  expect(miniPictures([player("full", 8, [[0, 0, 20], [1, 1, 20]])], "positions", 400, project, 40)[0].thin).toBe(false);
});

it("never shows the team's numbers in place of a picked player who is not in the answer", () => {
  const data = {
    teams: [{ team_id: "a", players: [player("busy", 8, [[0, 0, 40]])], positions: moments([[0, 0, 40]], 8) }],
  } as unknown as Parameters<typeof shownOf>[0];
  const teams = [{ id: "a", name: "North", rounds_won: null, missing: {} }];
  expect(shownOf(data, { teamId: "a", playerId: null, kind: "positions" }, teams).layer?.total).toBe(40);
  const gone = shownOf(data, { teamId: "a", playerId: "dee", kind: "positions" }, teams);
  expect(gone.player).toBeUndefined();
  expect(gone.layer).toBeNull();
});
