import type { components } from "../api/schema";
import { TeamLogo } from "../teams/TeamLogo";
import type { TeamColours } from "./useCoachTeam";

type Team = components["schemas"]["Team"];

// The team's logo, or its initials, then its name in the team's colour. `logoAfter` shows the logo after the name, as
// the prototype's top bar does for the second team.
export function TeamName({ team, colours, logoAfter = false }: { team?: Team; colours: TeamColours; logoAfter?: boolean }) {
  const name = team?.name?.trim();
  return (
    // A long name is cut short to fit the bar, so the full name is always one hover away.
    <span className="review-team" data-team={team && colours.get(team.id)} data-logo={logoAfter ? "after" : undefined}
      title={name || team?.missing.name}>
      <TeamLogo name={name} className="review-monogram" />
      {name || "Team unknown"}
    </span>
  );
}
