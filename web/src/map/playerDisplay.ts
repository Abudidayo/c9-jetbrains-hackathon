export function weaponName(weapon: string | null) {
  return weapon ?? "Weapon unavailable";
}

export function playerName(name?: string | null) {
  return name?.trim() || "Unknown player";
}

export const healthNotRecorded = "Health not recorded";
