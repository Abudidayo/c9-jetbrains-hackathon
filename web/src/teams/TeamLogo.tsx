import { useState } from "react";
import { teamInitials, teamLogo } from "./teamLogos";
import "./team-logo.css";

// A team's logo where the prototype shows one. A team that isn't on the logo list, or whose logo isn't installed or
// doesn't load, keeps its initials ("?" without a name), so a missing logo shows as missing and never as a blank box.
// `className` gives both the size the screen uses. The logo sits in a box of that size, as the initials do, so the box can
// carry the team-colour ring (`team-logo.css`) that a dark logo's light-silhouette filter would otherwise turn white.
export function TeamLogo({ name, className }: { name: string | null | undefined; className: string }) {
  const logo = teamLogo(name);
  const [failed, setFailed] = useState<string>();
  if (logo && failed !== logo.src) {
    return (
      <span className={`${className} team-logo-frame`}>
        <img
          className="team-logo" src={logo.src} alt="" data-invert={logo.invert || undefined}
          onError={() => setFailed(logo.src)}
        />
      </span>
    );
  }
  return <span className={className} aria-hidden="true">{teamInitials(name) || "?"}</span>;
}
