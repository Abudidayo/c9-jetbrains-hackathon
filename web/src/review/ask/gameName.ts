import type { components } from "../../api/schema";

type GameLabel = components["schemas"]["GameLabel"];

const dayAndMonth = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/**
 * A game by its opponent and date, and by its map when that isn't the open game's, as the maps of one series share the
 * rest. One that isn't about a single team, or has no known opponent, by both teams.
 */
export function gameName(game: GameLabel, openMap: string | null, opponent?: string | null, thisGame = false) {
  const teams = thisGame ? "This game" : opponent ? `vs ${opponent}` : `${game.team_one ?? "Unnamed team"} vs ${game.team_two ?? "unnamed team"}`;
  // The service writes "Sep" in its own sentences, where this format has "Sept".
  const date = game.date ? dayAndMonth.format(new Date(game.date)).replace("Sept", "Sep") : "date not recorded";
  const elsewhere = !thisGame && game.map?.toLowerCase() !== openMap?.toLowerCase();
  return `${teams}, ${date}${elsewhere ? `, ${game.map ?? "map not recorded"}` : ""}`;
}
