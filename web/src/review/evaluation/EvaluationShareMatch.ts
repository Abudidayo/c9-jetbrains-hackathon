import type { components } from "../../api/schema";
import { apiDate } from "../../api/time";

/** What gives the match away, so that it stays out of a public link (DECISIONS D-042). */
export interface SharedMatch {
  /** The whole match, as the page shows it in place of a title until the coach writes one. */
  title: string;
  /** The other team's name, or both teams' when the coach's team is not known. */
  names: string[];
  /** The day it was played, as "2030-01-01" (UTC), when known. */
  day: string | null;
  /** Rounds won by each team, when both are known. */
  score: [number, number] | null;
}

/** No match to keep out. */
export const noMatch: SharedMatch = { title: "", names: [], day: null, score: null };

/** What a public link must leave out for this game. The coach's own team name and the map alone do not give it away. */
export function sharedMatch(game: components["schemas"]["Game"], title: string, coachTeamId?: string | null): SharedMatch {
  const others = game.teams.some(team => team.id === coachTeamId)
    ? game.teams.filter(team => team.id !== coachTeamId)
    : game.teams;
  const played = game.started_at ? apiDate(game.started_at) : null;
  const day = played && !Number.isNaN(played.getTime()) ? played.toISOString().slice(0, 10) : null;
  const [first, second] = game.teams;
  const score: [number, number] | null = first?.rounds_won != null && second?.rounds_won != null
    ? [first.rounds_won, second.rounds_won]
    : null;
  return { title, names: others.flatMap(team => team.name?.trim() ? [team.name] : []), day, score };
}

/**
 * Text as it is compared, so that the same words match however they were typed or stored: a letter and its accent as
 * one character or two, or with the accent left off, look-alike forms (full-width letters), hidden characters (a soft
 * hyphen, a zero-width space), any dash or minus as "-", and any run of spaces as one.
 */
const plain = (text: string) => text
  .normalize("NFKD")
  .replace(/[\p{M}\p{Cf}]/gu, "")
  .replace(/[\p{Pd}\u2212]/gu, "-")
  .replace(/\s+/g, " ")
  .trim();
const comparable = (text: string) => plain(text).toLowerCase();

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// A name counts only as a whole word: "South" is in "South's retakes", not in "Southpaw".
const hasWord = (text: string, word: string) =>
  Boolean(word) && new RegExp(`(?<![\\p{L}\\p{N}])${escaped(word)}(?![\\p{L}\\p{N}])`, "u").test(text);

// A slash between two numbers is a count when the next words say what is counted: "3/9 rounds", "13/9 first bloods".
// Without them "13/9" is read as the score and "3/9" as the day: a count is written with what it counts, a score or a
// date seldom is, and a note too many left out does not give the match away.
const counted = ["rounds?", "retakes?", "kills?", "deaths?", "duels?", "trades?", "plants?", "defuses?", "entr(?:y|ies)",
  "clutch(?:es)?", "picks?", "fights?", "pistols?", "ecos?", "buys?", "saves?", "smokes?", "flash(?:es)?", "moll(?:y|ies)",
  "walls?", "ults?", "ultimates?", "abilit(?:y|ies)", "attempts?", "tries", "shots?", "headshots?", "hits?", "peeks?",
  "executes?", "rush(?:es)?", "players?", "times", "first (?:bloods?|kills?|deaths?)", "opening (?:kills?|duels?)"]
  .join("|");
const count = String.raw`(?! (?:of (?:the |our |their )?)?(?:${counted})(?!\p{L}))`;

// "13-11", "13:11", "13 - 11", "13-09", "13 to 11", "13 rounds to 11" or "13/11", either way round.
const hasScore = (text: string, [a, b]: [number, number]) => {
  const between = String.raw`\s*(?:[-:]|\s(?:rounds? )?to\s)\s*`;
  const pair = (x: number, y: number) => String.raw`0*${x}(?:${between}0*${y}(?!\d)|\s*/\s*0*${y}(?![\d/])${count})`;
  return new RegExp(String.raw`(?<!\d)(?:${pair(a, b)}|${pair(b, a)})`, "u").test(text);
};

const months = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october",
  "november", "december"];
// A month's name, whole or cut short to three letters or more: "sep", "sept", "september", not "sepia" or "mayhem".
const month = String.raw`(${months.map(name => name.slice(0, 3)).join("|")})(\p{L}*)\.?`;
const ordinal = String.raw`(\d{1,2})(?:st|nd|rd|th)?`;
const gap = String.raw`[\s,./-]*`;
// A year with a month's name is written in full or as '26. Four figures that can't be a year are a time: "24 Aug 1800".
const year = String.raw`(?:${gap}((?:19|20)\d{2}|'\d{2}))?`;
const sep = String.raw`\s*[-/.]\s*`;
const dayForms: { form: RegExp; read: (parts: string[]) => [string, number, string | undefined][] }[] = [
  // 2026-09-03, 2026/9/3, 2026 / 09 / 03
  { form: new RegExp(String.raw`(?<!\d)(\d{4})${sep}(\d{1,2})${sep}(\d{1,2})(?!\d)`, "g"), read: ([, y, m, d]) => [[d, Number(m), y]] },
  // 03/09/2026, 3.9.26, 03 / 09 / 2026, 03 09 2026, and 9/3/2026 as written in the US
  {
    form: new RegExp(String.raw`(?<!\d)(\d{1,2})(?:${sep}(\d{1,2})${sep}(\d{4}|\d{2})| (\d{1,2}) ((?:19|20)\d{2}))(?!\d)`, "g"),
    read: ([, first, second = "", y, spaced, spacedYear]) => {
      const month = second || spaced;
      const written = y ?? spacedYear;
      return [[first, Number(month), written], [month, Number(first), written]];
    },
  },
  // 3/9 without a year, unless what follows says it counts something, as in "3/9 rounds"
  {
    form: new RegExp(String.raw`(?<!\d|\d${sep})(\d{1,2})\s*/\s*(\d{1,2})(?!\d|${sep}\d)${count}`, "gu"),
    read: ([, first, second]) => [[first, Number(second), undefined], [second, Number(first), undefined]],
  },
  // 3 Sep 2026, 03 Sept 2026, 3rd of September, 3-sep-26
  {
    form: new RegExp(String.raw`(?<![\p{L}\p{N}])${ordinal}(?:\s*of)?${gap}${month}${year}(?![\p{L}\p{N}])`, "gu"),
    read: ([, d, short, rest, y]) => [[d, monthOf(short + rest), y]],
  },
  // Sep 3, 2026, September 3rd, September the 3rd
  {
    form: new RegExp(String.raw`(?<![\p{L}\p{N}])${month}${gap}(?:the )?${ordinal}${year}(?![\p{L}\p{N}])`, "gu"),
    read: ([, short, rest, d, y]) => [[d, monthOf(short + rest), y]],
  },
];

// "Round 2 may be a force buy" and "they may 2-stack B" name no day. Only where the words round it can be nothing else:
// a date that stays in a link gives the match away, and a note too many left out does not.
const leadsToDate = "on|of|from|since|until|till|by|before|after|the|this|last|lost|won|drew|beat|played|scrim|vs|against"
  .split("|").map(word => `[${word[0].toUpperCase()}${word[0]}]${word.slice(1)}`).join("|");
const subject = String.raw`(?<=\p{L} )(?<!(?<!\p{L})(?:${leadsToDate}) )`;
const afterMay = "be|not|have|also|still|even|never|need|want|try|go|come|get|do|take|use|rush|push|stack|lurk|rotate"
  + "|peek|force|save|buy|play|hold";
const notMay: [RegExp, string][] = [
  [/(?<![\p{L}\p{N}])[Mm]ay (\d{1,2}-(?:stack|man|men|player|people)(?!\p{L}))/gu, "might $1"],
  [new RegExp(String.raw`${subject}may (\d{1,2} (?:stack|man)(?!\p{L}))`, "gu"), "might $1"],
  [new RegExp(String.raw`${subject}(\d{1,2}) may (${afterMay})(?!\p{L})`, "gu"), "$1 might $2"],
];
const withoutVerbMay = (text: string) => notMay.reduce((kept, [form, might]) => kept.replace(form, might), plain(text));

function monthOf(word: string) {
  return months.findIndex(name => name.startsWith(word)) + 1;
}

/** Whether the text names this day, in any of the ways a coach writes a date. Without a year, day and month are enough. */
function hasDay(text: string, isoDay: string) {
  const [y, m, d] = isoDay.split("-").map(Number);
  const sameYear = (written: string | undefined) => {
    if (written === undefined) return true;
    const digits = written.replace("'", "");
    return digits.length === 4 ? Number(digits) === y : Number(digits) === y % 100;
  };
  return dayForms.some(({ form, read }) => [...text.matchAll(form)].some(parts =>
    read(parts).some(([writtenDay, writtenMonth, writtenYear]) =>
      Number(writtenDay) === d && writtenMonth === m && sameYear(writtenYear))));
}

/**
 * Whether a title or a note names the match: the whole match, the other team, the day it was played or the final
 * score. One check for the public title and the notes, so the match stays on this machine (D-042).
 */
export function namesMatch(text: string, match: SharedMatch) {
  const words = comparable(text);
  if (!words) return false;
  const title = comparable(match.title);
  return (Boolean(title) && words.includes(title))
    || match.names.some(name => hasWord(words, comparable(name)))
    || (match.day !== null && hasDay(comparable(withoutVerbMay(text)), match.day))
    || (match.score !== null && hasScore(words, match.score));
}
