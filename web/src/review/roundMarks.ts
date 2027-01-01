import type { components } from "../api/schema";
import { abilityInfo } from "../map/abilities";
import { spikeChange, type RoundFrame, type Timeline } from "../map/frame";
import { playerName } from "../map/playerDisplay";
import { secondsFrom } from "./roundClock";
import type { PlayerSettings } from "./playerSettings";
import type { TeamColours } from "./useCoachTeam";

type Round = components["schemas"]["Round"];
type Player = { player_id: string; name?: string | null; team_id?: string | null; agent?: string | null };

/** A piece of a mark's words: a player's name carries their team, so it can be shown in its colour. */
export type MarkWord = { text: string; team?: "coach" | "opponent" };

/** One thing that happened in the round, where it goes on the timeline and what it says on hover. */
export interface RoundMark {
  kind: "barriers" | "plant" | "defused" | "kill" | "cast";
  seconds: number;
  team?: "coach" | "opponent";
  words: MarkWord[];
  /** Whether the feed recorded a readable time for it. One that didn't still sits where the feed put it. */
  timed: boolean;
}

export const markText = (mark: RoundMark) => mark.words.map(({ text }) => text).join("");

/**
 * What the timeline shows for a round: the barrier drop, the plant and a defuse, each kill and each use of an ability,
 * in time order. Only what the record gives: a drop or a plant it doesn't have has no mark, and nothing is placed
 * outside the round's recorded time. Kills and abilities follow the coach's settings. A defuse names how the round
 * ended, so it shows only where the result may be seen.
 */
export function roundMarks({ timeline, frameAt, start, duration, clock, colours, settings, showResult }: {
  timeline: Timeline | null; frameAt: ((at: string) => RoundFrame) | null; start: number; duration: number | null;
  clock: Round["clock"]; colours: TeamColours; settings: Pick<PlayerSettings, "kills" | "abilities">; showResult: boolean;
}): RoundMark[] {
  if (duration === null || !Number.isFinite(start)) return [];
  // A mark names players as the list beside the map does at that moment. Someone not in that list at that moment is
  // named from the game's roster.
  function playerAt(at: string, id: string): Player | undefined {
    return frameAt?.(at).players.find(player => player.player_id === id)
      ?? timeline?.roster?.find(player => player.player_id === id);
  }
  const name = (player: Player | undefined): MarkWord => ({
    text: playerName(player?.name), team: player?.team_id ? colours.get(player.team_id) : undefined,
  });
  const marks: RoundMark[] = [];
  const drop = clock?.barriers_drop;
  if (typeof drop === "number" && drop >= 0 && drop <= duration) {
    marks.push({ kind: "barriers", seconds: drop, words: [{ text: "Barriers drop" }], timed: true });
  }
  for (const event of timeline?.events ?? []) {
    const seconds = secondsFrom(start, event.at);
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > duration) continue;
    const timed = event.time_recorded !== false;
    if (event.kind === "kill") {
      if (!settings.kills) continue;
      const killer = playerAt(event.at, event.killer_id);
      marks.push({ kind: "kill", seconds, timed, team: name(killer).team,
        words: [name(killer), { text: " killed " }, name(playerAt(event.at, event.victim_id))] });
    } else if (event.kind === "spike") {
      const change = spikeChange(event);
      if (change?.kind === "planted") {
        const planter = event.player_id ? playerAt(event.at, event.player_id) : undefined;
        const site = change.site ? ` on ${change.site}` : "";
        marks.push({ kind: "plant", seconds, timed,
          words: planter ? [name(planter), { text: ` planted the spike${site}` }] : [{ text: `Spike planted${site}` }] });
      } else if (change?.kind === "defused" && showResult) {
        marks.push({ kind: "defused", seconds, timed, words: [{ text: "Spike defused" }] });
      }
    } else if (event.kind === "cast" && settings.abilities && !event.screen_deploy) {
      // An inferred Toxic Screen deployment is not a use of its own: the cast before it is.
      const caster = playerAt(event.at, event.player_id);
      marks.push({ kind: "cast", seconds, timed, team: name(caster).team,
        words: [name(caster), { text: ` used ${abilityInfo(caster?.agent ?? null, event.ability_id).name}` }] });
    }
  }
  // In time order, a use of an ability after the kill at the same moment.
  return marks.sort((a, b) => a.seconds - b.seconds || Number(a.kind === "cast") - Number(b.kind === "cast"));
}

/**
 * Moves marks apart so that none covers another, each crowd centred on where it really happened. `xs` are the marks'
 * centres in time order and `widths` how wide each one is; every mark stays between 0 and `room`. When the marks can't
 * all fit, each shares the room in proportion to its width. Returns each mark's centre and width.
 */
export function spreadOut(xs: readonly number[], widths: readonly number[], room: number) {
  const total = widths.reduce((sum, width) => sum + width, 0);
  const scale = total > room && total > 0 ? room / total : 1;
  const sized = widths.map(width => width * scale);
  // A crowd is a run of marks that touch, side by side: each mark's centre is the first one's plus its offset.
  type Crowd = { first: number; last: number; offsets: number[]; start: number };
  const place = (crowd: Crowd) => {
    const shift = crowd.offsets.reduce((sum, offset, index) => sum + xs[crowd.first + index] - offset, 0);
    const lo = sized[crowd.first] / 2;
    const hi = room - crowd.offsets[crowd.offsets.length - 1] - sized[crowd.last] / 2;
    crowd.start = Math.max(lo, Math.min(Math.max(lo, hi), shift / crowd.offsets.length));
  };
  const left = (crowd: Crowd) => crowd.start - sized[crowd.first] / 2;
  const right = (crowd: Crowd) => crowd.start + crowd.offsets[crowd.offsets.length - 1] + sized[crowd.last] / 2;
  const crowds: Crowd[] = [];
  xs.forEach((_, index) => {
    let crowd: Crowd = { first: index, last: index, offsets: [0], start: 0 };
    place(crowd);
    while (crowds.length && right(crowds[crowds.length - 1]) > left(crowd) + 0.01) {
      const before = crowds.pop()!;
      const join = before.offsets[before.offsets.length - 1] + (sized[before.last] + sized[crowd.first]) / 2;
      crowd = {
        first: before.first, last: crowd.last, start: 0,
        offsets: [...before.offsets, ...crowd.offsets.map(offset => offset + join)],
      };
      place(crowd);
    }
    crowds.push(crowd);
  });
  return crowds.flatMap(crowd => crowd.offsets.map((offset, index) =>
    ({ x: crowd.start + offset, width: sized[crowd.first + index] })));
}
