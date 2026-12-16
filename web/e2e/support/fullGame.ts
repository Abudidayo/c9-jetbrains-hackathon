import type { Page } from "@playwright/test";
import { serviceRequest } from "./longNames";

/**
 * The invented two-round drill stretched to a full 24-round game (13-11), by repeating its two rounds. Many layout
 * findings only show with a full game's 24 round chips and economy columns (PRs #43, #52, #71). Every round is still
 * the invented practice round; only the count changes.
 */
export const fullGameRounds = 24;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the service's answers are reshaped as plain JSON here.
type Json = Record<string, any>;

/** Blue wins 13-11: the odd rounds of the first half, rounds 13 to 18, and the last round. */
const blueWins = (number: number) => (number <= 12 ? number % 2 === 1 : number <= 18 || number === 24);

function shift(iso: string, seconds: number) {
  return new Date(Date.parse(iso) + seconds * 1000).toISOString().replace(".000Z", "Z");
}

function stretchDetail(detail: Json): Json {
  const [first, second] = detail.rounds as Json[];
  let blue = 0;
  let red = 0;
  const rounds = Array.from({ length: fullGameRounds }, (_, index) => {
    const number = index + 1;
    if (blueWins(number)) blue += 1; else red += 1;
    const source = blueWins(number) ? first : second;
    const secondHalf = number > 12;
    return {
      ...source,
      number,
      started_at: shift(first.started_at, index * 100),
      ended_at: shift(first.started_at, index * 100 + 56),
      teams: (source.teams as Json[]).map((team) => ({
        ...team,
        side: (team.team_id === "blue") !== secondHalf ? "attacker" : "defender",
      })),
      score_after: [{ team_id: "blue", rounds_won: blue }, { team_id: "red", rounds_won: red }],
    };
  });
  const teams = (detail.game.teams as Json[]).map((team) => ({ ...team, rounds_won: team.id === "blue" ? blue : red }));
  return { ...detail, game: { ...detail.game, teams }, rounds };
}

export async function useFullGame(page: Page) {
  await page.route(serviceRequest, async (route) => {
    const url = new URL(route.request().url());
    const round = /^\/api\/games\/([^/]+)\/rounds\/(\d+)$/.exec(url.pathname);
    if (round) {
      // Each round's timeline is the drill's round of the same winner.
      const number = Number(round[2]);
      const source = blueWins(number) ? 1 : 2;
      const response = await route.fetch({ url: url.href.replace(/\/rounds\/\d+$/, `/rounds/${source}`) });
      return route.fulfill({ response, json: { ...(await response.json()), round_number: number } });
    }
    const response = await route.fetch();
    if (/^\/api\/games\/[^/]+$/.test(url.pathname)) {
      return route.fulfill({ response, json: stretchDetail(await response.json()) });
    }
    if (/^\/api\/games\/[^/]+\/stats\/economy$/.test(url.pathname)) {
      const economy = await response.json();
      const buys = Array.from({ length: fullGameRounds }, (_, index) => (economy.buys as Json[]).map((buy) => ({
        ...buy,
        round_number: index + 1,
        kind: index === 0 || index === 12 ? "pistol" : "eco",
      }))).flat();
      return route.fulfill({ response, json: { ...economy, buys } });
    }
    return route.fulfill({ response });
  });
}
