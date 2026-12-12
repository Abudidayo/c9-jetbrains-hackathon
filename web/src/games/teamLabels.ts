import type { components } from "../api/schema";

type Opponent = components["schemas"]["LibraryTeam"];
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

// An opponent recorded without an ID is known only by its recorded name.
export function opponentKey(team: Opponent) {
  return team.id ? `id:${team.id}` : `name:${team.name ?? ""}`;
}

// A team with an ID and a team recorded by the same name only find different games, so the
// name-only one says so.
function nameOnly(team: Opponent, teams: Opponent[]) {
  if (team.id || !team.name) return false;
  const name = normalizeLabel(team.name);
  return name !== "" && teams.some((other) => other.id && normalizeLabel(other.name ?? "") === name);
}

// Numbered along with every team in the Library, so a team keeps its number from the list of teams.
export function opponentLabels(opponents: Opponent[], teams: Opponent[]) {
  const all = [...teams, ...opponents.filter((team) => !teams.some(({ id }) => id === team.id))];
  return numberedLabels(all, opponentKey, (team) => ({
    name: team.name?.trim() || "Unknown opponent",
    note: nameOnly(team, all) ? "name only" : undefined,
  }));
}
