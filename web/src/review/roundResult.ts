import type { components } from "../api/schema";

type Round = components["schemas"]["Round"];
type Team = components["schemas"]["Team"];

export function roundResult(round: Round, teams: Team[]) {
  const winner = teams.find(team => team.id === round.winner_team_id);
  const other = teams.find(team => team.id !== winner?.id)?.name?.trim();
  const name = winner?.name?.trim();
  const reason = round.end_reason?.trim().toLowerCase() || null;
  let how = "how it ended unavailable";
  if (reason?.includes("elimin")) how = other && winner ? `all of ${other} killed` : "all opponents killed";
  else if (reason?.includes("defus")) how = "spike defused";
  else if (reason?.includes("explo") || reason?.includes("detonat")) how = "spike exploded";
  else if (reason?.includes("time")) how = "time ran out";
  else if (reason?.includes("surrender") || reason?.includes("forfeit")) {
    how = other && winner ? `${other} surrendered` : "opponents surrendered";
  }
  return {
    winner,
    how,
    label: `${name ? `${name} won` : "Winner unknown"}, ${how}`,
    title: reason === null ? round.missing.end_reason : undefined,
  };
}
