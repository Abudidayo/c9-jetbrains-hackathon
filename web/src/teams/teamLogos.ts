import manifest from "./team-logos.json";
import { installedTeamLogos } from "./installedLogos";

export interface TeamLogoEntry {
  name: string;
  aliases: string[];
  vlrTeamId: number;
  logoUrl: string;
  /** A dark logo, drawn as a light silhouette so it shows on the app's dark panels. */
  invert?: boolean;
}

export const teamLogoEntries: readonly TeamLogoEntry[] = manifest.teams;

// "Esports" and "Gaming" at the end of a name are often left off, so "FUT", "FUT Esports" and "FUTEsports" are the same
// team. The suffix is cut once the spaces are gone, so it is found wherever the spaces were.
const SUFFIX = /(?:e?sports?|gaming)+$/u;

/** The form two ways of writing a team's name share: no case, accents, spaces, punctuation or trailing suffix. */
export function normaliseTeamName(name: string): string {
  const compact = name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  // A name that is only the suffix keeps it, so "Esports" is not the empty name.
  return compact.replace(SUFFIX, "") || compact;
}

function buildIndex(teams: readonly TeamLogoEntry[]) {
  const index = new Map<string, TeamLogoEntry>();
  for (const team of teams) {
    for (const name of [team.name, ...team.aliases]) {
      const key = normaliseTeamName(name);
      if (key && !index.has(key)) index.set(key, team);
    }
  }
  return index;
}

const index = buildIndex(teamLogoEntries);

/** The team on the logo list with this name or alias, if any. */
export function findTeamLogo(name: string | null | undefined): TeamLogoEntry | undefined {
  const key = name ? normaliseTeamName(name) : "";
  return key ? index.get(key) : undefined;
}

/** The installed logo for a team name, or nothing when the team isn't on the list or its logo isn't installed. */
export function teamLogo(name: string | null | undefined): { src: string; invert: boolean } | undefined {
  const team = findTeamLogo(name);
  const src = team && installedTeamLogos[String(team.vlrTeamId)];
  return src ? { src, invert: Boolean(team.invert) } : undefined;
}

/** Up to two initials, the stand-in for a team with no logo. */
export function teamInitials(name: string | null | undefined): string {
  const words = name?.match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.slice(0, 2).map((word) => Array.from(word)[0]).join("");
}
