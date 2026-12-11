import type { components } from "../api/schema";
import type { TeamColours } from "./useCoachTeam";

type Team = components["schemas"]["Team"];

export function TeamName({ team, colours }: { team?: Team; colours: TeamColours }) {
  const name = team?.name?.trim();
  const initials = name?.split(/\s+/).slice(0, 2).map((word) => word[0]).join("");
  return (
    // A long name is cut short to fit the bar, so the full name is always one hover away.
    <span className="review-team" data-team={team && colours.get(team.id)} title={name || team?.missing.name}>
      <span className="review-monogram" aria-hidden="true">{initials || "?"}</span>
      {name || "Team unknown"}
    </span>
  );
}
