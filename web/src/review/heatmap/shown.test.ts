import { describe, expect, it } from "vitest";
import type { components } from "../../api/schema";
import { heatMapWords, miniPictures, miniSummary, shownOf } from "./shown";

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

  it("draws every player on one scale, so the same count is as bright on every small map", () => {
    const drawn = miniPictures([busy, steady, thin], "positions", 400, project, 40);
    expect(drawn.map((picture) => picture.thin)).toEqual([false, false, true]);
    // A square of 12 alone, on its own and in another player's map, is as bright wherever it is drawn.
    const twelve = miniPictures([steady, player("other", 8, [[9, 9, 12]])], "positions", 400, project, 40);
    expect(twelve[1].spots[0].o).toBe(twelve[0].spots[1].o);
    // A thin player is marked, not drawn on a scale of its own.
    const alone = miniPictures([thin], "positions", 400, project, 40)[0].spots[0].o;
    expect(drawn[2].spots[0].o).toBeLessThan(alone);
  });

  it("does not give two thin players the same brightness for different counts", () => {
    // Two thin players, with 4 and 20 moments in one square each, beside a full player spread thinly over the map.
    const four = player("four", 2, [[0, 0, 4]]);
    const twenty = player("twenty", 2, [[0, 0, 20]]);
    const spread = player("spread", 8, Array.from({ length: 30 }, (_, index): [number, number, number] => [index * 5, 0, 1]));
    const [few, many] = miniPictures([four, twenty, spread], "positions", 400, project, 40);
    expect(few.thin && many.thin).toBe(true);
    expect(many.spots[0].o).toBeGreaterThan(few.spots[0].o);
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

describe("heatMapWords", () => {
  // An invented answer for team "a" with one kills layer, and nothing left out or without a team.
  const answerWith = (kills: components["schemas"]["HeatLayer"]) => ({
    game_ids: ["g"], filters: { side: "attacker", part: null, rounds: null }, excluded_rounds: [], unassigned_by_kind: [],
    teams: [{ team_id: "a", players: [], positions: null, kills, deaths: null }],
  }) as unknown as Parameters<typeof shownOf>[0];
  const kills = (total: number | null, unplaced: number | null) => ({
    unit: "kills" as const, total, unplaced, cells: [], counted_over: scope(6), missing: {},
  });
  const teams = [{ id: "a", name: "North", rounds_won: null, missing: {} }];
  const wordsFor = (layer: ReturnType<typeof kills>) => {
    const data = answerWith(layer);
    const shown = shownOf(data, { teamId: "a", playerId: null, kind: "kills" }, teams);
    return heatMapWords({ data, shown, teamId: "a", kind: "kills", side: "attacker" });
  };

  it("never says a team had none when how many had no recorded position is itself not recorded", () => {
    // None placed, and the count of kills with no position is missing: some may have had no position.
    const words = wordsFor(kills(0, null));
    expect(words.empty).toBe("No kills on attack were placed for North over 6 rounds of this game.");
    expect(words.empty).not.toMatch(/have no kills/);
  });

  it("says a team had none only when nothing was counted, placed or not", () => {
    expect(wordsFor(kills(0, 0)).empty).toBe("North have no kills on attack over 6 rounds of this game.");
    expect(wordsFor(kills(0, 2)).empty).toMatch(/^North have 2 kills on attack over 6 rounds of this game, /);
  });

  it("says nothing was built from any rounds when there is no layer", () => {
    const data = answerWith(kills(3, 0));
    const shown = shownOf(data, { teamId: "a", playerId: null, kind: "deaths" }, teams);
    const words = heatMapWords({ data, shown, teamId: "a", kind: "deaths", side: "attacker" });
    expect(words.empty).toBe("Not recorded.");
    expect(words.builtFrom).toBeNull();
  });
});

it("says a player's small map is not recorded, with no round count, when the layer is missing", () => {
  const few = player("few", 8, [[0, 0, 20]]);
  const words = (kind: "positions" | "kills") => miniSummary({ player: few, kind, thin: false, stale: false, unsure: false }, null);
  expect(words("kills")).toBe("not recorded");
  expect(words("positions")).toBe("20 moments over 8 rounds");
});
