import { countOf, gameCount } from "./teamLabels";

export interface RosterProgress {
  /** The team's games, from the same answer as the counts below, so they are always counted over one set of games. */
  total: number;
  /** The newest games checked for players, unreadable ones included. */
  checked: number;
  /** Games checked whose records could not be read: their players are unknown, not none. */
  unreadable: number;
  /** Games read with at least one of the team's players recorded. */
  found: number;
  /** Whether the other games are still being checked, or the checking stopped because a request failed. */
  rest: "checking" | "stopped";
}

/**
 * What the Players column says about the games behind it, in the coach's words. Players are counted over the games
 * read. Games that could not be read and games not checked yet are said apart, never counted as games with no players.
 */
export function rosterCoverage({ total, checked, unreadable, found, rest }: RosterProgress): string {
  if (total <= 0) return "No players recorded.";
  const unchecked = Math.max(0, total - checked);
  if (checked <= 0) {
    if (rest === "checking") return `Checking ${total === 1 ? "the game" : `${total} games`} for players, newest first.`;
    return `${total === 1 ? "The game" : `The ${total} games`} could not be checked for players.`;
  }
  const read = checked - unreadable;
  const sentences: string[] = [];
  if (read > 0) {
    const all = !unchecked && !unreadable;
    // Which games the players were counted over: all of them, the newest ones checked so far, or only those read.
    const [of, among] = all ? [gameCount(total), total === 1 ? "this game" : `these ${total} games`]
      : unreadable ? [`${gameCount(read)} read`, read === 1 ? "the game read" : `the ${read} games read`]
        : [`the newest ${gameCount(read)}`, read === 1 ? "the newest game" : `the newest ${read} games`];
    sentences.push(found > 0 ? `Players recorded in ${found} of ${of}.` : `No players recorded in ${among}.`);
  }
  if (unreadable > 0) {
    sentences.push(total === 1 ? "This game could not be read." : `${countOf(unreadable, "game")} could not be read.`);
  }
  if (unchecked > 0) {
    sentences.push(rest === "checking" ? `Checking the other ${unchecked}.` : `The other ${unchecked} could not be checked.`);
  }
  return sentences.join(" ");
}
