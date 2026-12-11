import type { components } from "../api/schema";

type Round = components["schemas"]["Round"];
type Team = components["schemas"]["Team"];

// The feed's side as recorded ("attacker" in the match data), in the words a coach uses.
const sideWords: Record<string, string> = {
  attacker: "attack", attack: "attack", defender: "defense", defense: "defense", defence: "defense",
};
const halfNames = ["First half", "Second half", "Overtime"];

function halfOf(number: number) {
  return number <= 12 ? 0 : number <= 24 ? 1 : 2;
}

/**
 * Rounds 1 to 12, 13 to 24, then overtime. A half says which side the coach's team played when every one of its rounds
 * recorded the same side. Otherwise it is only named, so a missing side is never guessed.
 */
export function roundHalves(rounds: Round[], coachTeam?: Team) {
  const halves: { key: number; rounds: Round[] }[] = [];
  for (const round of rounds) {
    const key = halfOf(round.number);
    const last = halves.at(-1);
    if (last?.key === key) last.rounds.push(round);
    else halves.push({ key, rounds: [round] });
  }
  return halves.map(({ key, rounds }) => {
    const sides = new Set(rounds.map((round) => {
      const side = round.teams.find((team) => team.team_id === coachTeam?.id)?.side?.trim().toLowerCase();
      return side ? sideWords[side] : undefined;
    }));
    const [side] = sides;
    const name = coachTeam?.name?.trim();
    const label = key < 2 && sides.size === 1 && side && name ? `${name} on ${side}` : halfNames[key];
    return { key, label, rounds };
  });
}

/** Rounds won by each team up to and including the chosen round, or null when a winner on the way is unknown. */
export function scoreAfter(rounds: Round[], number: number, teams: Team[]) {
  const counted = rounds.slice(0, rounds.findIndex((round) => round.number === number) + 1);
  if (!counted.length || counted.some((round) => !teams.some((team) => team.id === round.winner_team_id))) return null;
  return teams.map((team) => counted.filter((round) => round.winner_team_id === team.id).length);
}
