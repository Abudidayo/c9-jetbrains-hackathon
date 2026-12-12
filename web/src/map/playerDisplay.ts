export const weaponUnavailable = "Weapon unavailable";

export function playerName(name?: string | null) {
  return name?.trim() || "Unknown player";
}
