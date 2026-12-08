import type { components } from "../api/schema";

type Team = components["schemas"]["Team"];

export function TeamName({ team }: { team?: Team }) {
  const name = team?.name?.trim();
  const initials = name?.split(/\s+/).slice(0, 2).map((word) => word[0]).join("");
  return (
    <span className="review-team" title={name ? undefined : team?.missing.name}>
      <span className="review-monogram" aria-hidden="true">{initials || "?"}</span>
      {name || "Team unknown"}
    </span>
  );
}
