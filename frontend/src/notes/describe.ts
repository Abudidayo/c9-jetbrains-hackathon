import type { BoardItem } from "@/store/boardEditSlice";

const SHAPE_NAMES = {
  arrow: "Arrow",
  line: "Line",
  freehand: "Freehand stroke",
  rect: "Rectangle",
  circle: "Circle",
} as const;

const SIDE_WORDS = { attack: "attack", defense: "defense" } as const;

/** One line a person recognises an item by: the note text, "Arrow", "Omen Dark Cover", "Jett (attack)". */
export function describeItem(item: BoardItem): string {
  switch (item.kind) {
    case "note": {
      const text = item.text.replace(/\s+/g, " ").trim();
      return text === "" ? "Empty note" : text;
    }
    case "drawing":
      return SHAPE_NAMES[item.shape];
    case "token":
      return item.token_type === "ability" && item.ability
        ? `${item.agent.name} ${item.ability.name}`
        : `${item.agent.name} (${SIDE_WORDS[item.side]})`;
  }
}

/** The same, for a short label: notes are quoted and cut at `max` characters. */
export function shortDescription(item: BoardItem, max = 40): string {
  const text = describeItem(item);
  if (item.kind !== "note") return text;
  return `"${text.length > max ? `${text.slice(0, max - 1)}...` : text}"`;
}
