import { getAgentByName } from "./catalog";
import snapshot from "./data/map-metadata.json";
import { installedCatalog } from "./installedAssets";
import { abilityIconUrl } from "./mapImages";

// The keys a player presses for them: C, Q, E, then X.
const keyOrder = ["Grenade", "Ability1", "Ability2", "Ultimate"];
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const key = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

type CatalogAbility = { slot: string; name: string };

export interface AbilityInfo {
  name: string;
  /** Undefined when the ability is not one of this agent's abilities in the installed catalog. */
  slot: string | undefined;
  /** Undefined when the icon is not installed. Show the name instead. */
  iconUrl: string | undefined;
}

function abilitiesOf(agentId: string): readonly CatalogAbility[] {
  const installed = installedCatalog?.agents.find((agent) => agent.id === agentId)?.abilities;
  return installed ?? snapshot.agents.find((agent) => agent.id === agentId)?.abilities ?? [];
}

/** The agent's abilities from the installed game data, else from the bundled catalog. Empty for an unknown agent. */
export function agentAbilities(agent: string | null): readonly CatalogAbility[] {
  const found = getAgentByName(agent);
  return found ? abilitiesOf(found.id) : [];
}

function catalogAbility(agent: string | null, abilityId: string) {
  const found = getAgentByName(agent);
  const ability = found && abilitiesOf(found.id).find((item) => key(item.name) === key(abilityId));
  return found && ability ? { agentId: found.id, ability } : undefined;
}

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
  const recorded = new Set(recordedIds.map(key));
  return abilitiesOf(found.id)
    .filter((ability) => keyOrder.includes(ability.slot) && !recorded.has(key(ability.name)))
    .sort((a, b) => keyOrder.indexOf(a.slot) - keyOrder.indexOf(b.slot))
    .map((ability) => ability.name);
}

export const isToxicScreen = (id: string) => key(id) === "toxicscreen";

/**
 * Utility a player places from afar, from a map view or Astra's Astral Form, instead of throwing it from where they
 * stand. The feed records only where the player stood, which says nothing of where it acted: Astra's stars sit
 * anywhere on the map and are turned into a smoke, a pulse or a pull later, often from across the map.
 */
const placedFromAfar = new Set([
  "astralform", "gravitywell", "novapulse", "nebula", "dissipate", "cosmicdivide", // Astra
  "skysmoke", "orbitalstrike", // Brimstone
  "darkcover", "fromtheshadows", // Omen
  "ruse", // Clove
  "guidedsalvo", "armageddon", // Tejo
]);

/** True when where the player stood says nothing of where the ability acted (`placedFromAfar`). */
export const isPlacedFromAfar = (id: string) => placedFromAfar.has(key(id));

/**
 * Keeps one mark for the round only for a Toxic Screen: Viper sends its line of emitters forward from where she stands,
 * so the spot she cast from is where the wall starts, though not how far it reaches. A switch on or off later is one
 * screen, wherever she is then.
 *
 * Every other utility that stays is placed somewhere the feed does not record, so a mark at the caster for the round
 * would read as the utility being there. Trapwire spans between surfaces, Arc Rose can be put through a wall, Turret,
 * Trademark, Rendezvous, Sonic Sensor and Shear are placed at the spot the player aims at, and the rest is thrown or
 * placed from afar.
 */
export function utilityOriginKey(player: string, id: string) {
  return isToxicScreen(id) ? `${player}:toxicscreen` : undefined;
}
