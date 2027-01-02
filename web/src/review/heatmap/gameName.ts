import type { components } from "../../api/schema";
import { apiDate } from "../../api/time";

type Game = components["schemas"]["Game"];

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export const opponentOf = (game: Game, teamId: string | undefined) => game.teams.find(team => team.id !== teamId);
export const opponentName = (game: Game, teamId: string | undefined) =>
  opponentOf(game, teamId)?.name?.trim() || "Team unknown";
export const dayOf = (game: Game) => game.started_at ? day.format(apiDate(game.started_at)) : null;

/** A game as the games picker lists it: its date and the opponent of the team shown, such as "1 Feb 2030 vs South". */
export function gameName(game: Game, teamId: string | undefined) {
  return `${dayOf(game) ?? "Date unavailable"} vs ${opponentName(game, teamId)}`;
}
