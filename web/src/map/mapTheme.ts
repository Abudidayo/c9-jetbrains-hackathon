import { useMemo, type CSSProperties } from "react";

/**
 * The map's clean look, in one place: the floor, its raised details, the walls, the floor's edge, the sites and the
 * names written on it. The map picture is painted in these colours, and every map sets them as CSS variables
 * (`mapThemeStyle`) for the marks and names drawn over it.
 */
export const mapColours = {
  floor: "#22242a",
  detail: "#2a2d33",
  wall: "#474b54",
  edge: "#545964",
  /** Bone over the floor, as a share of bone. */
  siteShare: 0.06,
  label: "#8f939c",
  siteLabel: "#d6d6d3",
} as const;

/**
 * One colour per ability key, C, Q, E and X, none of them teal or red, so an ability's mark never reads as a team. An
 * ability that is not one of the agent's four keys is drawn in the names' grey.
 */
export const abilityColours: Readonly<Record<string, string>> = {
  Grenade: "#dba26a",
  Ability1: "#a98bff",
  Ability2: "#9ad7f7",
  Ultimate: "#f2efe9",
};
export const abilityColour = (slot: string | undefined) => (slot && abilityColours[slot]) || mapColours.label;
/** The key a player presses for an ability's slot, or undefined for a slot that is not one of the four. */
export const abilityKeyLetter = (slot: string | undefined) =>
  ({ Grenade: "C", Ability1: "Q", Ability2: "E", Ultimate: "X" } as Record<string, string>)[slot ?? ""];
/** An ability's colour as the CSS variable its marks and rows read. */
export const abilityStyle = (slot: string | undefined) => ({ "--ability": abilityColour(slot) }) as CSSProperties;

/** Viper's Toxic Screen: the line it was sent along, its dark edge and its chevrons, in the game's own green. */
export const toxicColours = { line: "#64f974", edge: "#123a22", chevron: "#d4ffae" } as const;

const BONE = [236, 232, 225] as const;

const hex = (colour: string) => [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16)) as [number, number, number];
const mix = (from: readonly number[], to: readonly number[], share: number) =>
  from.map((value, index) => Math.round(value + (to[index] - value) * share)) as [number, number, number];

/** The map's colours as CSS variables, for the element that holds a map. */
export const mapThemeStyle = {
  "--map-floor": mapColours.floor,
  "--map-detail": mapColours.detail,
  "--map-wall": mapColours.wall,
  "--map-edge": mapColours.edge,
  "--map-site": `rgb(${mix(hex(mapColours.floor), BONE, mapColours.siteShare).join(" ")})`,
  "--map-label": mapColours.label,
  "--map-site-label": mapColours.siteLabel,
  "--map-toxic": toxicColours.line,
} as CSSProperties;

// How the game's minimap is read, as the prototype traced it: an opaque pixel is floor, a yellowish one is a site,
// a bright one is a wall and a light grey one a raised detail. A floor pixel next to a clear one is the edge.
const FLOOR_ALPHA = 128;
const WALL_LIGHT = 222;
const DETAIL_LIGHT = 150;
const SITE_WARMTH = 14;
const EDGE_WIDTH = 2;

/**
 * The minimap's pixels painted in the clean colours: `rgba` is the picture's pixels, `size` pixels a side. Pixels that
 * are not floor stay clear, so the picture still says where the floor is.
 */
export function paintMapPixels(rgba: Uint8ClampedArray, size: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba.length);
  const floor = hex(mapColours.floor);
  const site = mix(floor, BONE, mapColours.siteShare);
  const detail = hex(mapColours.detail);
  const wall = hex(mapColours.wall);
  const edge = hex(mapColours.edge);
  const opaque = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < size && y < size && rgba[(y * size + x) * 4 + 3] >= FLOOR_ALPHA;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!opaque(x, y)) continue;
      const at = (y * size + x) * 4;
      const [r, g, b] = [rgba[at], rgba[at + 1], rgba[at + 2]];
      const light = (r + g + b) / 3;
      let colour = light >= WALL_LIGHT ? wall : r - b > SITE_WARMTH ? site : light >= DETAIL_LIGHT ? detail : floor;
      for (let step = 1; step <= EDGE_WIDTH && colour !== edge; step++) {
        if (!opaque(x - step, y) || !opaque(x + step, y) || !opaque(x, y - step) || !opaque(x, y + step)) colour = edge;
      }
      out.set([colour[0], colour[1], colour[2], 255], at);
    }
  }
  return out;
}

const painted = new WeakMap<HTMLImageElement, string | null>();

/** The loaded minimap painted in the clean colours, as an image URL. Null when the browser cannot read its pixels. */
export function paintedMap(image: HTMLImageElement): string | null {
  if (painted.has(image)) return painted.get(image)!;
  let url: string | null = null;
  if (typeof CanvasRenderingContext2D !== "undefined") {
    try {
      const size = image.naturalWidth || image.width;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (context && size) {
        context.drawImage(image, 0, 0, size, size);
        const pixels = context.getImageData(0, 0, size, size);
        pixels.data.set(paintMapPixels(pixels.data, size));
        context.putImageData(pixels, 0, 0);
        url = canvas.toDataURL("image/png");
      }
    } catch {
      url = null;
    }
  }
  painted.set(image, url);
  return url;
}

/** The map picture to draw: the minimap in the clean colours, else the minimap as it comes. Painted once per picture. */
export function useMapPicture(image: HTMLImageElement | null) {
  return useMemo(() => image && { href: paintedMap(image) ?? image.src, painted: paintedMap(image) !== null }, [image]);
}
