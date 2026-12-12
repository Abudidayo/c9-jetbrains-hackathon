import type { components } from "../api/schema";

type Round = components["schemas"]["Round"];
type Team = components["schemas"]["Team"];

const neutralWords = new Set(["spike", "bomb", "round", "team", "opponent", "opponents", "all", "player", "players", "win", "won", "type"]);
// Every word the endings below are read from. Words run together without a change of case, such as SPIKEDEFUSED,
// are read as these words when they make it up exactly, so case and spacing don't change how a reason reads.
const reasonWords = new Set([
  ...neutralWords, "forfeit", "forfeited", "surrender", "surrendered", "elimination", "eliminated", "defuse", "defused",
  "defusal", "explosion", "exploded", "detonation", "detonated", "time", "timer", "up", "over", "out", "of", "limit",
  "expired", "elapsed", "reached", "ran", "run",
]);

function splitRunTogether(word: string): string[] {
  if (reasonWords.has(word)) return [word];
  const splits: (string[] | undefined)[] = [[]];
  for (let end = 1; end <= word.length; end++) {
    for (let start = 0; start < end && !splits[end]; start++) {
      const head = splits[start];
      const piece = word.slice(start, end);
      if (head && reasonWords.has(piece)) splits[end] = [...head, piece];
    }
  }
  return splits[word.length] ?? [word];
}

export function roundResult(round: Round, teams: Team[]) {
  const winner = teams.find(team => team.id === round.winner_team_id);
  const other = teams.find(team => team.id !== winner?.id)?.name?.trim();
  const name = winner?.name?.trim();
  const reason = round.end_reason?.trim() || null;
  // Overtime describes when the round was played. The other neutral words name the participants or the round.
  const words = (reason ?? "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
    .flatMap(splitRunTogether);
  const cause = words.join(" ").replace(/\bover ?time\b/g, "").split(" ").filter(word => word && !neutralWords.has(word));
  let how: string | undefined;
  let spikeEnding: "defused" | "exploded" | undefined;
  // With a word that isn't known, such as "cancelled", the reason may say that nobody surrendered.
  if (words.every(word => reasonWords.has(word)) && words.some(word => /^(forfeit(ed)?|surrender(ed)?)$/.test(word))) {
    how = other && winner ? `${other} surrendered` : "opponents surrendered";
  } else if (cause.length && cause.every(word => /^(elimination|eliminated)$/.test(word))) {
    how = other && winner ? `all of ${other} killed` : "all opponents killed";
  } else if (cause.length && cause.every(word => /^(defuse|defused|defusal)$/.test(word))) {
    spikeEnding = "defused";
  } else if (cause.length && cause.every(word => /^(explosion|exploded|detonation|detonated)$/.test(word))) {
    spikeEnding = "exploded";
  } else if (/^(time ?up|time ?over|out ?of ?time|timer? (?:limit )?(?:expired|elapsed|reached|ran out|run out))$/.test(cause.join(" "))) {
    how = "time ran out";
  }
  if (spikeEnding) how = `spike ${spikeEnding}`;
  const winnerNote = winner ? undefined : round.missing.winner_team_id;
  // The service reports only an absent reason as missing, not a blank one.
  const reasonNote = how !== undefined ? undefined
    : (reason === null && round.missing.end_reason) || "The record's wording for how the round ended wasn't recognised.";
  const ending = how ?? "how it ended unavailable";
  const winnerLabel = winner ? `${name || "Team unknown"} won` : "Winner unknown";
  return {
    winner,
    winnerLabel,
    spikeEnding,
    how: ending,
    label: `${winnerLabel}, ${ending}`,
    title: [winnerNote, reasonNote].filter(Boolean).join(" ") || undefined,
  };
}
