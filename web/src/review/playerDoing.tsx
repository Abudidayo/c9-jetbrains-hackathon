import { timestampMicros } from "../api/timestamps";
import { abilityInfo } from "../map";
import type { Timeline } from "../map/frame";
import type { PlayerDoing } from "../map/MapView";
import { SpikeIcon } from "../map/SpikeIcon";
import { AbilityIcon } from "./utility/AbilityIcon";

/** An ability counts as just used for as long as its tag stays on the map (RecentCasts). */
export const JUST_USED_SECONDS = 3;
/**
 * A plant takes 4 seconds and a defuse 7 in the game. The feed records when one starts and when it is done, but not
 * when one is let go, so a player is shown planting or defusing no longer than that after the start.
 */
const SPIKE_SECONDS = { plant: 4, defuse: 7 } as const;

type Step = { player: string; at: number; doing: PlayerDoing };
type SpikeStep = { player: string | null; at: number; started: keyof typeof SPIKE_SECONDS | null };
type Death = { player: string; at: number };

/**
 * What each player was doing at each moment of a round, from its recorded events alone: an ability they used in the
 * last few seconds, and a plant or defuse they started and that is neither done, cut short by their death nor past its
 * time. An event whose time was not recorded says nothing of a moment. Returns a function of the moment, in
 * microseconds.
 */
export function roundDoing(timeline: Timeline) {
  const agents = new Map((timeline.players ?? []).map(player => [player.player_id, player.agent]));
  const casts: Step[] = [];
  const spike: SpikeStep[] = [];
  const deaths: Death[] = [];
  for (const event of timeline.events ?? []) {
    if (!event.time_recorded) continue;
    const at = timestampMicros(event.at);
    if (event.kind === "cast") {
      const info = abilityInfo(agents.get(event.player_id) ?? null, event.ability_id);
      casts.push({ player: event.player_id, at, doing: { key: `cast ${info.name}`, text: `Used ${info.name}`,
        icon: info.iconUrl ? <AbilityIcon info={info} /> : undefined } });
    } else if (event.kind === "spike") {
      const action = event.action.toLowerCase();
      spike.push({ player: event.player_id, at, started: action === "player-started-plantbomb" ? "plant"
        : action === "player-started-defusebomb" ? "defuse" : null });
    } else if (event.kind === "kill") {
      deaths.push({ player: event.victim_id, at });
    }
  }
  return (now: number): ReadonlyMap<string, readonly PlayerDoing[]> => {
    const doing = new Map<string, PlayerDoing[]>();
    const add = (player: string, fact: PlayerDoing) => {
      const list = doing.get(player) ?? [];
      if (!list.some(({ key }) => key === fact.key)) list.push(fact);
      doing.set(player, list);
    };
    // Any later spike event, such as the plant being done, ends the one before.
    let last: SpikeStep = { player: null, at: 0, started: null };
    for (const step of spike) if (step.at <= now) last = step;
    const { player, at, started } = last;
    if (player && started && now - at < SPIKE_SECONDS[started] * 1_000_000
      && !deaths.some(death => death.player === player && death.at >= at && death.at <= now)) {
      add(player, { key: started, text: started === "plant" ? "Planting" : "Defusing",
        icon: <SpikeIcon planted={started === "defuse"} /> });
    }
    // The most recent use first.
    for (let index = casts.length - 1; index >= 0; index--) {
      const cast = casts[index];
      if (cast.at <= now && now - cast.at < JUST_USED_SECONDS * 1_000_000) add(cast.player, cast.doing);
    }
    return doing;
  };
}
