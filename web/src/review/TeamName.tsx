import type { components } from "../api/schema";
import type { TeamColours } from "./useCoachTeam";

type Team = components["schemas"]["Team"];

export function TeamName({ team, colours }: { team?: Team; colours: TeamColours }) {
  const name = team?.name?.trim();
  const initials = name?.split(/\s+/).slice(0, 2).map((word) => word[0]).join("");
  return (
    <span className="review-team" data-team={team && colours.get(team.id)} title={name ? undefined : team?.missing.name}>
      <span className="review-monogram" aria-hidden="true">{initials || "?"}</span>
      {name || "Team unknown"}
    </span>
  );
}
