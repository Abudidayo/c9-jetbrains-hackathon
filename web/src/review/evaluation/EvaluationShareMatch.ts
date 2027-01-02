import type { components } from "../../api/schema";
import { apiDate } from "../../api/time";

/** What gives the match away, so that it stays out of a public link (DECISIONS D-042). */
export interface SharedMatch {
  /** The whole match, as the page shows it in place of a title until the coach writes one. */
  title: string;
  /**
   * Words that point to this one match: the other team's name (both teams' when the coach's team is not known) and
   * the day it was played, written the ways a coach might write it.
   */
  names: string[];
  /** Rounds won by each team, when both are known. */
  score: [number, number] | null;
}

/** No match to keep out. */
export const noMatch: SharedMatch = { title: "", names: [], score: null };

const day = (month: "short" | "long") =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month, year: "numeric", timeZone: "UTC" });

/** What a public link must leave out for this game. The coach's own team name and the map alone do not give it away. */
export function sharedMatch(game: components["schemas"]["Game"], title: string, coachTeamId?: string | null): SharedMatch {
  const others = game.teams.some(team => team.id === coachTeamId)
    ? game.teams.filter(team => team.id !== coachTeamId)
    : game.teams;
  const played = game.started_at ? apiDate(game.started_at) : null;
  const days = played && !Number.isNaN(played.getTime())
    ? [day("short").format(played), day("long").format(played), played.toISOString().slice(0, 10)]
    : [];
  const [first, second] = game.teams;
  const score: [number, number] | null = first?.rounds_won != null && second?.rounds_won != null
    ? [first.rounds_won, second.rounds_won]
    : null;
  return { title, names: [...others.flatMap(team => team.name?.trim() ? [team.name] : []), ...days], score };
}

const comparable = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// A name counts only as a whole word: "South" is in "South's retakes", not in "Southpaw".
const hasWord = (text: string, word: string) =>
  Boolean(word) && new RegExp(`(?<![\\p{L}\\p{N}])${escaped(word)}(?![\\p{L}\\p{N}])`, "u").test(text);
const hasScore = (text: string, [a, b]: [number, number]) =>
  new RegExp(`(?<!\\d)(${a}\\s*[-–:]\\s*${b}|${b}\\s*[-–:]\\s*${a})(?!\\d)`).test(text);

/**
 * Whether a title or a note names the match: the whole match, the other team, the day it was played or the final
 * score. One check for the public title and the notes, so the match stays on this machine (D-042).
 */
export function namesMatch(text: string, match: SharedMatch) {
  // A day with its time, as in "2030-01-01T18:00:00Z", still names the day.
  const words = comparable(text).replace(/(\d{4}-\d{2}-\d{2})t(?=\d)/g, "$1 ");
  if (!words) return false;
  const title = comparable(match.title);
  return (Boolean(title) && words.includes(title))
    || match.names.some(name => hasWord(words, comparable(name)))
    || (match.score !== null && hasScore(words, match.score));
}
