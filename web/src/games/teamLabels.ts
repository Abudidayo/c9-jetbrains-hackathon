import type { components } from "../api/schema";

type LibraryTeam = components["schemas"]["LibraryTeam"];
export type TeamLabel = { name: string; note?: string };

export function labelText({ name, note }: TeamLabel) {
  return note ? `${name} (${note})` : name;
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
// list order, so each can be told apart from the others.
export function numberedLabels<T>(items: T[], key: (item: T) => string, label: (item: T) => TeamLabel) {
  const labels = items.map(label);
  const displayText = (item: TeamLabel) => normalizeLabel(labelText(item));
  const texts = labels.map(displayText);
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
export function teamKey(team: LibraryTeam) {
  return team.id.trim() ? `id:${team.id}` : `name:${team.name ?? ""}`;
}

function teamName(team: LibraryTeam) {
  return team.name?.trim() || "Unknown team";
}

// What My team calls each team. The Library's teams come first, in list order, so each keeps its number everywhere on
// the page. An opponent recorded without an ID says so when it reads like a team with one, as the two find different games.
export function teamLabels(teams: LibraryTeam[], opponents: LibraryTeam[] = []) {
  const all = [...teams, ...opponents.filter((team) => !teams.some(({ id }) => id === team.id))];
  const withId = new Set(all.filter(({ id }) => id.trim()).map((team) => normalizeLabel(teamName(team))));
  return numberedLabels(all, teamKey, (team) => ({
    name: teamName(team),
    note: !team.id.trim() && withId.has(normalizeLabel(teamName(team))) ? "name only" : undefined,
  }));
}
