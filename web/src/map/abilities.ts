import type { components } from "../api/schema";
import { getAgentByName } from "./catalog";
import snapshot from "./data/map-metadata.json";
import { installedCatalog } from "./installedAssets";
import { abilityIconUrl } from "./mapImages";
import { sameSpelling, spellingKey as key } from "./spelling";
import type { Timeline } from "./frame";

type Cast = components["schemas"]["Cast"];

// The keys a player presses for them: C, Q, E, then X.
const keyOrder = ["Grenade", "Ability1", "Ability2", "Ultimate"];
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

type CatalogAbility = { slot: string; name: string };

export interface AbilityInfo {
  name: string;
  /** Undefined when the ability is not one of this agent's abilities in the installed catalog. */
  slot: string | undefined;
  /** Undefined when the icon is not installed. Show the name instead. */
  iconUrl: string | undefined;
}

/**
 * A name as the game writes it in a sentence. The catalog spells a few in capitals only, Killjoy's "ALARMBOT" and
 * "TURRET" and all of Yoru's, while the board writes them like every other ability: "Alarmbot", "Turret",
 * "Dimensional Drift". A name with any small letter, such as "FRAG/ment" or "GravNet", is kept as it is.
 */
function sentenceName(name: string) {
  if (name !== name.toUpperCase() || name === name.toLowerCase()) return name;
  return name.toLowerCase().replace(/(^|[\s/-])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase());
}

const named = new Map<string, readonly CatalogAbility[]>();

function abilitiesOf(agentId: string): readonly CatalogAbility[] {
  const cached = named.get(agentId);
  if (cached) return cached;
  const installed = installedCatalog?.agents.find((agent) => agent.id === agentId)?.abilities;
  const abilities = (installed ?? snapshot.agents.find((agent) => agent.id === agentId)?.abilities ?? [])
    .map((ability) => ({ slot: ability.slot, name: sentenceName(ability.name) }));
  named.set(agentId, abilities);
  return abilities;
}

/** The agent's abilities from the installed game data, else from the bundled catalog. Empty for an unknown agent. */
export function agentAbilities(agent: string | null): readonly CatalogAbility[] {
  const found = getAgentByName(agent);
  return found ? abilitiesOf(found.id) : [];
}

/**
 * Match data IDs that name an ability differently from the catalog, by agent, with the name to show. Astra's E is one
 * ID for both Nebula and Dissipate, so it reads as both. Her stars have no catalog entry: the match data counts them as
 * an ability whose charges are the stars she has left to place. She places them from Astral Form, so they take its
 * icon.
 */
const feedNames: Record<string, Record<string, { catalog: string; name: string }>> = {
  astra: {
    nebuladissipate: { catalog: "nebula", name: "Nebula / Dissipate" },
    stars: { catalog: "astralform", name: "Stars" },
  },
};

function catalogAbility(agent: string | null, abilityId: string) {
  const found = getAgentByName(agent);
  if (!found) return undefined;
  const alias = feedNames[key(found.name)]?.[key(abilityId)];
  const wanted = alias?.catalog ?? key(abilityId);
  const ability = abilitiesOf(found.id).find((item) => key(item.name) === wanted);
  return ability ? { agentId: found.id, ability: alias ? { ...ability, name: alias.name } : ability } : undefined;
}

/** True for Astra's stars, which the match data counts as an ability of their own. */
export const isStars = (id: string) => key(id) === "stars";

/** "slow-orb" as "Slow orb". An ID that is only a code reads as an unnamed ability. */
function readable(abilityId: string) {
  const words = abilityId.replace(/[-_\s]+/g, " ").trim();
  if (!words || uuid.test(abilityId)) return "Unnamed ability";
  return words[0].toUpperCase() + words.slice(1);
}

/** The ability's name, slot and installed icon, found by its name in the agent's abilities. */
export function abilityInfo(agent: string | null, abilityId: string): AbilityInfo {
  const found = catalogAbility(agent, abilityId);
  if (!found) return { name: readable(abilityId), slot: undefined, iconUrl: undefined };
  const { agentId, ability } = found;
  return { name: ability.name, slot: ability.slot, iconUrl: abilityIconUrl(agentId, ability.slot) };
}

/** Whether two recorded IDs of one agent's abilities are the same ability, in any spelling. */
export const sameAbility = sameSpelling;

/** Sorts abilities in the order of the keys a player presses for them. Unknown abilities come last. */
export function abilityKeyOrder(info: AbilityInfo) {
  const index = info.slot ? keyOrder.indexOf(info.slot) : -1;
  return index === -1 ? keyOrder.length : index;
}

/**
 * The agent's C, Q, E and X abilities that have no recorded ID here, by name. Empty when one of the recorded IDs is
 * not in the catalog, because then the names cannot be compared.
 */
export function abilitiesWithoutRecord(agent: string | null, recordedIds: readonly string[]): string[] {
  const found = getAgentByName(agent);
  if (!found || recordedIds.some((id) => !catalogAbility(agent, id))) return [];
  const recorded = new Set(recordedIds.map((id) => catalogAbility(agent, id)!.ability.slot));
  return abilitiesOf(found.id)
    .filter((ability) => keyOrder.includes(ability.slot) && !recorded.has(ability.slot))
    .sort((a, b) => keyOrder.indexOf(a.slot) - keyOrder.indexOf(b.slot))
    .map((ability) => ability.name);
}

export const isToxicScreen = (id: string) => key(id) === "toxicscreen";

/**
 * How far a Toxic Screen can reach at most, along the ground from where Viper stood, in game units (centimetres): 60
 * metres, 30 emitters 2 metres apart (VALORANT Fandom wiki, Toxic Screen stats; the 30 emitters are counted in game, and
 * no patch has changed the length). It burns through walls, so nothing on the map shortens it. A screen can be sent
 * shorter, so this is the most it could reach, never where the wall ended.
 */
export const TOXIC_SCREEN_MAX_REACH = 6000;

/**
 * Utility a player places from afar, from a map view or Astra's Astral Form, instead of throwing it from where they
 * stand. The feed records only where the player stood, which says nothing of where it acted: Astra's stars sit
 * anywhere on the map and are turned into a smoke, a pulse or a pull later, often from across the map.
 */
const placedFromAfar = new Set([
  "stars", "astralform", "gravitywell", "novapulse", "nebuladissipate", "nebula", "dissipate", "cosmicdivide", // Astra
  "skysmoke", "orbitalstrike", // Brimstone
  "darkcover", "fromtheshadows", // Omen
  "ruse", // Clove
  "guidedsalvo", "armageddon", // Tejo
]);

/** True when the ability is placed from afar (`placedFromAfar`). */
export const isPlacedFromAfar = (id: string) => placedFromAfar.has(key(id));

/**
 * Utility put down at a spot the player aims at, a few metres off or through a wall, instead of thrown, fired or sent
 * out from where they stand: Vyse's Arc Rose and Shear, Cypher's Trapwire and Spycam, Killjoy's Turret, Alarmbot and
 * Lockdown, Chamber's Trademark and Rendezvous, Deadlock's Sonic Sensor and Sage's Barrier Orb.
 */
const placedAtAim = new Set([
  "arcrose", "shear", "trapwire", "spycam", "turret", "alarmbot", "lockdown", "trademark", "rendezvous", "sonicsensor",
  "barrierorb",
]);

/**
 * True when the ability acts away from where the player stood: placed from afar or at a spot they aimed at. The feed
 * records only where the player stood, so Replay never marks that spot as where it was placed.
 */
export const isPlacedAway = (id: string) => placedFromAfar.has(key(id)) || placedAtAim.has(key(id));

/**
 * The uses that sent a Toxic Screen out, each kept as a mark for the round: Viper sends its line of emitters forward
 * from where she stands, so that spot is where the wall starts, though not how far it reaches. Every other utility that
 * stays is placed or lands somewhere the feed does not record, so a mark at the caster for the round would read as the
 * utility being there.
 *
 * Replay and Utility use the service's decision because only the original frame order tells us whether
 * a zero charge at the cast time came from an earlier update or the cast itself.
 */
export function screenDeploys(timeline: Timeline): ReadonlySet<Cast> {
  return new Set((timeline.events ?? []).filter((event): event is Cast => event.kind === "cast"
    && event.screen_deploy && isToxicScreen(event.ability_id) && event.time_recorded && Boolean(event.cast_position)));
}
