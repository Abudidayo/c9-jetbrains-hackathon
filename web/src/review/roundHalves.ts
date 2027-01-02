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

/**
 * How many rounds the game had, for "Round 3 of 22". Unknown when some are missing from the record, as the ones left
 * don't say how many were played.
 */
export function roundTotal({ rounds, missing }: Pick<components["schemas"]["GameDetail"], "rounds" | "missing">) {
  if (!rounds?.length || missing.rounds || rounds.some(({ number }) => number > rounds.length)) return undefined;
  return rounds.length;
}

/** Every round after 24 is overtime. */
export const isOvertime = (number: number) => number > 24;

// A regulation half is 12 rounds. The halves follow the round number alone.
function halfOf(number: number) {
  return number <= 12 ? 0 : isOvertime(number) ? 2 : 1;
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
