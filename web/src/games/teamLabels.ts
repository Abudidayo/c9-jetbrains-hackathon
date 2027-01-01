import type { components } from "../api/schema";

type LibraryTeam = components["schemas"]["LibraryTeam"];
// `unnamed` marks words that stand in for a missing name, so a badge shows "?" and not their initials.
export type TeamLabel = { name: string; note?: string; unnamed?: boolean };

export function labelText({ name, note }: TeamLabel) {
  return note ? `${name} (${note})` : name;
}

// A map as a coach writes it: the service may list "ascent" or "Ascent".
export function mapLabel(name: string) {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export function countOf(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

export function gameCount(count: number) {
  return countOf(count, "game");
}

// Names that look the same on the page, where headings are in capitals and an accent can be stored in two ways.
function normalizeLabel(text: string) {
  return text.replace(/\s+/g, " ").trim().toUpperCase().normalize();
}

// Teams or players that would still read the same, such as two teams with no recorded name, are numbered in
// list order, so each can be told apart from the others and from the labels already taken.
export function numberedLabels<T>(
  items: T[], key: (item: T) => string, label: (item: T) => TeamLabel, taken: TeamLabel[] = [],
) {
  const labels = items.map(label);
  const displayText = (item: TeamLabel) => normalizeLabel(labelText(item));
  const texts = [...labels, ...taken].map(displayText);
  const used = new Set(texts);
  return new Map(items.map((item, index): [string, TeamLabel] => {
    const own = labels[index];
    const text = texts[index];
    if (texts.indexOf(text) === texts.lastIndexOf(text)) return [key(item), own];
    let number = 0;
    let numbered: TeamLabel;
    let candidate: string;
    do {
      number += 1;
      numbered = { ...own, note: own.note ? `${own.note}, ${number}` : String(number) };
      candidate = displayText(numbered);
    } while (used.has(candidate));
    used.add(candidate);
    return [key(item), numbered];
  }));
}

// A team recorded without an ID is known only by its recorded name. A blank ID counts as absent, as in the service.
export function teamKey(team: { id: string; name?: string | null }) {
  return team.id.trim() ? `id:${team.id}` : `name:${team.name ?? ""}`;
}

export function teamFromKey(key: string | undefined): { id?: string; name?: string } {
  if (!key) return {};
  return key.startsWith("id:") ? { id: key.slice(3) } : { name: key.slice(5) };
}

export function nameLabel(team?: { name: string | null }): TeamLabel {
  const name = team?.name?.trim();
  return name ? { name } : { name: "Unknown team", unnamed: true };
}

// What My team calls each team. A team on the Library's list has the same label everywhere on the page, so its label
// never depends on the opponents. An opponent recorded without an ID says so when it has the name of a team on the list,
// as the two find different games.
export function teamLabels(teams: LibraryTeam[], opponents: LibraryTeam[] = []) {
  const listed = numberedLabels(teams, teamKey, nameLabel);
  const names = new Set(teams.map((team) => normalizeLabel(nameLabel(team).name)));
  const others = numberedLabels(
    opponents.filter((team) => !listed.has(teamKey(team))),
    teamKey,
    (team) => {
      const label = nameLabel(team);
      return { ...label, note: !team.id.trim() && names.has(normalizeLabel(label.name)) ? "name only" : undefined };
    },
    [...listed.values()],
  );
  return new Map([...listed, ...others]);
}

// What My team calls a team in one of its games. A game that names no opponent differs from one against a team whose
// name is missing. A game added since the page opened can bring a team with no label yet.
export function labelFor(labels: Map<string, TeamLabel>, team?: LibraryTeam | null): TeamLabel {
  if (!team || (!team.id.trim() && !team.name?.trim())) return { name: "Opponent not recorded", unnamed: true };
  return labels.get(teamKey(team)) ?? nameLabel(team);
}

type EvaluationStatus = components["schemas"]["EvaluationStatus"];

// What the coach reads for an evaluation's status. The saved values stay "In progress" and "Done"; the screen says it
// the way agent select does: drafting, then locked in (DECISIONS D-063).
const evaluationWords: Record<EvaluationStatus, string> = {
  "Not started": "Not started", "In progress": "Drafting", Done: "Locked in",
};

export function evaluationStatusWords(status: EvaluationStatus) {
  return evaluationWords[status];
}
