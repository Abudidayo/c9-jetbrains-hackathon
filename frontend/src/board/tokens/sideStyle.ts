import type { Token } from "@/contract/board-doc";

/**
 * Attack is orange with a solid ring, defense is blue with a dashed ring. Orange and blue stay apart for the common
 * colour-vision deficiencies, and the ring style says the same thing without colour. Both read on dark and light maps
 * because every ring sits on a dark halo.
 */
export interface SideStyle {
  color: string;
  /** Konva dash array for the ring, empty for solid. */
  dash: number[];
  label: string;
}

export const SIDE_STYLES: Record<Token["side"], SideStyle> = {
  attack: { color: "#ff8a2b", dash: [], label: "Attack" },
  defense: { color: "#3fa6ff", dash: [7, 4], label: "Defense" },
};

export const HALO_COLOR = "rgb(8 10 14 / 85%)";
export const DISC_COLOR = "#161b24";
export const SELECTION_COLOR = "#ffffff";

/** Letters shown when an ability has no icon: the game's default keys. */
export const SLOT_LETTERS = { Grenade: "C", Ability1: "Q", Ability2: "E", Ultimate: "X" } as const;

/** Up to two initials: "Omen" -> "OM", "KAY/O" -> "KO", "Dimensional Drift" -> "DD". */
export function initials(name: string): string {
  const words = name.split(/[^A-Za-z0-9]+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return (words[0]![0]! + words[words.length - 1]![0]!).toUpperCase();
}

/** A stable dark colour for a name, for discs drawn without art. White text reads on all of them. */
export function discColor(name: string): string {
  let hash = 0;
  for (const ch of name.toLowerCase()) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return `hsl(${hash % 360} 38% 30%)`;
}
