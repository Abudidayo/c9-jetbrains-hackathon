import { getAgentByName } from "./catalog";

export const weaponUnavailable = "Weapon unavailable";
export const isGameId = (value: string) => /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);

export function playerName(name?: string | null) {
  return name?.trim() || "Unknown player";
}

export function agentName(agent: string | null) {
  const raw = agent?.trim();
  const known = getAgentByName(agent);
  if (known) return known.name;
  // The service may supply a character ID when it has no display name.
  return raw && !isGameId(raw) ? raw : undefined;
}
