import type { MatchTimeline } from "@/contract/match-timeline";

type Player = MatchTimeline["players"][number];
type Team = MatchTimeline["teams"][number];

const clean = (value: string | null | undefined): string => value?.trim() ?? "";

/**
 * A readable name for a player. Replay files carry no player names, so a name can be missing (null or empty) and the
 * label falls back to the seat and the agent: "Player 3 (Jett)", or "Player 3" when the agent is unknown too.
 * `index` is the player's position in `match.players`, counted from 0.
 */
export function playerDisplayName(
  player: { name?: string | null; agent?: { name: string } | null },
  index: number,
): string {
  const name = clean(player.name);
  if (name !== "") return name;
  const agent = clean(player.agent?.name);
  return agent !== "" ? `Player ${index + 1} (${agent})` : `Player ${index + 1}`;
}

/** A readable name for a team: its own name, else "Team 1" / "Team 2" by position. */
export function teamDisplayName(team: { name?: string | null }, index: number): string {
  const name = clean(team.name);
  return name !== "" ? name : `Team ${index + 1}`;
}

/** The display names of both teams of a match. */
export function teamNames(teams: readonly Team[]): [string, string] {
  return [
    teams[0] ? teamDisplayName(teams[0], 0) : "Team 1",
    teams[1] ? teamDisplayName(teams[1], 1) : "Team 2",
  ];
}

/** True when at least one player has no usable name (so the UI can say names are not in the file). */
export function hasUnnamedPlayers(players: readonly Player[]): boolean {
  return players.some((player) => clean(player.name) === "");
}
