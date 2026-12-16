import { describe, expect, it } from "vitest";
import { rosterCoverage, type RosterProgress } from "./rosterCoverage";

const say = (total: number, checked: number, unreadable: number, found: number, rest: RosterProgress["rest"] = "stopped") =>
  rosterCoverage({ total, checked, unreadable, found, rest });

describe("rosterCoverage", () => {
  it.each([
    // Every game read.
    [say(4, 4, 0, 3), "Players recorded in 3 of 4 games."],
    [say(1, 1, 0, 1), "Players recorded in 1 of 1 game."],
    [say(2, 2, 0, 0), "No players recorded in these 2 games."],
    [say(1, 1, 0, 0), "No players recorded in this game."],
    // Some games still to check.
    [say(5, 3, 0, 1, "checking"), "Players recorded in 1 of the newest 3 games. Checking the other 2."],
    [say(5, 2, 0, 0, "checking"), "No players recorded in the newest 2 games. Checking the other 3."],
    [say(5, 1, 0, 0, "checking"), "No players recorded in the newest game. Checking the other 4."],
    [say(5, 0, 0, 0, "checking"), "Checking 5 games for players, newest first."],
    [say(1, 0, 0, 0, "checking"), "Checking the game for players, newest first."],
    // A request failed before every game was checked (Junie round 2, finding 6).
    [say(5, 2, 0, 0), "No players recorded in the newest 2 games. The other 3 could not be checked."],
    [say(5, 3, 0, 1), "Players recorded in 1 of the newest 3 games. The other 2 could not be checked."],
    [say(5, 0, 0, 0), "The 5 games could not be checked for players."],
    [say(1, 0, 0, 0), "The game could not be checked for players."],
    // Games whose records could not be read: their players are unknown, not none (finding 4).
    [say(1, 1, 1, 0), "This game could not be read."],
    [say(3, 3, 3, 0), "3 games could not be read."],
    [say(4, 4, 1, 2), "Players recorded in 2 of 3 games read. 1 game could not be read."],
    [say(4, 4, 2, 0), "No players recorded in the 2 games read. 2 games could not be read."],
    [say(4, 4, 3, 0), "No players recorded in the game read. 3 games could not be read."],
    [say(5, 3, 1, 1, "checking"), "Players recorded in 1 of 2 games read. 1 game could not be read. Checking the other 2."],
    [say(5, 3, 1, 0), "No players recorded in the 2 games read. 1 game could not be read. The other 2 could not be checked."],
    [say(5, 2, 2, 0), "2 games could not be read. The other 3 could not be checked."],
    // A team with no games left.
    [say(0, 0, 0, 0), "No players recorded."],
  ])("%s", (said, expected) => expect(said).toBe(expected));

  it("says every game exactly once, and never more games than the team has, in every combination", () => {
    const numbers = (text: string) => (text.match(/\d+/g) ?? []).map(Number);
    for (let total = 1; total <= 6; total++) {
      for (let checked = 0; checked <= total; checked++) {
        for (let unreadable = 0; unreadable <= checked; unreadable++) {
          const read = checked - unreadable;
          for (let found = 0; found <= read; found++) {
            for (const rest of ["checking", "stopped"] as const) {
              const text = say(total, checked, unreadable, found, rest);
              const unchecked = total - checked;
              expect(numbers(text).every(n => n <= total), text).toBe(true);
              // Players are never said to be missing from games that were not read.
              expect(/No players recorded/.test(text), text).toBe(read > 0 && found === 0);
              if (found > 0) expect(text, text).toContain(`Players recorded in ${found} of`);
              // Games not read are named apart, with the right reason.
              expect(/could not be read/.test(text), text).toBe(unreadable > 0);
              expect(/Checking/.test(text), text).toBe(unchecked > 0 && rest === "checking");
              expect(/could not be checked/.test(text), text).toBe(unchecked > 0 && rest === "stopped");
              if (checked > 0 && unchecked > 0) expect(text.toLowerCase(), text).toContain(`the other ${unchecked}`);
              if (checked === 0) expect(text.toLowerCase(), text).toContain(total === 1 ? "the game" : `${total} games`);
            }
          }
        }
      }
    }
  });
});
