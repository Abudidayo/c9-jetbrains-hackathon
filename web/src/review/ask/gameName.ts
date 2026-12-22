import type { components } from "../../api/schema";

type GameLabel = components["schemas"]["GameLabel"];

const dayAndMonth = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** A game by its opponent and date. One that isn't about a single team, or has no known opponent, by both teams. */
export function gameName(game: GameLabel, opponent?: string | null, thisGame = false) {
  const teams = thisGame ? "This game" : opponent ? `vs ${opponent}` : `${game.team_one ?? "Unnamed team"} vs ${game.team_two ?? "unnamed team"}`;
  return `${teams}, ${game.date ? dayAndMonth.format(new Date(game.date)) : "date not recorded"}`;
}
