import type { components } from "../api/schema";

type Round = components["schemas"]["Round"];
type Team = components["schemas"]["Team"];

// The feed's side as recorded ("attacker" in the match data), in the words a coach uses.
const sideWords: Record<string, "attack" | "defense"> = {
  attacker: "attack", attack: "attack", defender: "defense", defense: "defense", defence: "defense",
};

/** "attack" or "defense" for a side code on the list, ignoring case and spaces around it. Any other code is unknown. */
export function sideWord(side?: string | null) {
  const code = side?.trim().toLowerCase() ?? "";
  return Object.hasOwn(sideWords, code) ? sideWords[code] : undefined;
}
const halfNames = ["First half", "Second half", "Overtime"];

// A regulation half is 12 rounds, and every round after 24 is overtime. The halves follow the round number alone.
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
    const sides = new Set(rounds.map((round) => sideWord(round.teams.find((team) => team.team_id === coachTeam?.id)?.side)));
    const [side] = sides;
    const name = coachTeam?.name?.trim();
    const label = key < 2 && sides.size === 1 && side && name ? `${name} on ${side}` : halfNames[key];
    return { key, label, rounds };
  });
}
