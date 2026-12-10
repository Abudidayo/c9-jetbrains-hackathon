import type { components } from "../api/schema";

type Round = components["schemas"]["Round"];
type Team = components["schemas"]["Team"];

export function roundResult(round: Round, teams: Team[]) {
  const winner = teams.find(team => team.id === round.winner_team_id);
  const other = teams.find(team => team.id !== winner?.id)?.name?.trim();
  const name = winner?.name?.trim();
  const reason = round.end_reason?.trim() ? round.end_reason : null;
  let how = reason ?? "how it ended unavailable";
  if (reason === "elimination") how = other && winner ? `all of ${other} killed` : "all opponents killed";
  if (reason === "explosion") how = "spike exploded";
  return {
    winner,
    how,
    label: `${name ? `${name} won` : "Winner unknown"}, ${how}`,
    title: reason === null ? round.missing.end_reason : undefined,
  };
}
