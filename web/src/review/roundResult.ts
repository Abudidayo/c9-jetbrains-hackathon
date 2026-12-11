import type { components } from "../api/schema";

type Round = components["schemas"]["Round"];
type Team = components["schemas"]["Team"];

export function roundResult(round: Round, teams: Team[]) {
  const winner = teams.find(team => team.id === round.winner_team_id);
  const other = teams.find(team => team.id !== winner?.id)?.name?.trim();
  const name = winner?.name?.trim();
  const reason = round.end_reason?.trim() || null;
  // "Overtime" says when the round was played, not how it ended, so its "time" is not time running out.
  const words = (reason ?? "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()
    .replace(/[^a-z0-9]+/g, " ").replace(/\bover ?time\b/g, " ");
  const cause = words.replace(/[^a-z]/g, "").replace(/overtime/g, "");
  let how: string | undefined;
  let spikeEnding: "defused" | "exploded" | undefined;
  if (cause.includes("elimin")) how = other && winner ? `all of ${other} killed` : "all opponents killed";
  else if (cause.includes("defus")) spikeEnding = "defused";
  else if (cause.includes("explo") || cause.includes("detonat")) spikeEnding = "exploded";
  else if (cause.includes("surrender") || cause.includes("forfeit")) {
    how = other && winner ? `${other} surrendered` : "opponents surrendered";
  } else if (/time[a-z]*(expired|elapsed|ranout|runout|reached)/.test(cause)
    || /\b(time ?up|time ?over|out ?of ?time)\b/.test(words)) {
    how = "time ran out";
  }
  if (spikeEnding) how = `spike ${spikeEnding}`;
  const winnerNote = winner ? undefined : round.missing.winner_team_id;
  const reasonNote = reason === null ? round.missing.end_reason
    : how === undefined ? "The record's wording for how the round ended wasn't recognised." : undefined;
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
