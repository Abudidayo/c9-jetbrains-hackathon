import { palette, pictures } from "./art";

/** One colour's pixels as a path, a run of pixels at a time. */
type Fill = [colour: string, path: string];
const drawn = new Map<string, Fill[]>();

function draw(name: string): Fill[] {
  const known = drawn.get(name);
  if (known) return known;
  const [left, top, width, pixels] = pictures[name]!;
  const paths = new Map<string, string>();
  let at = 0;
  for (const [, count, colour] of pixels.matchAll(/(\d*)(\D)/g)) {
    const end = at + Number(count || 1);
    while (at < end) {
      // A run can go on into the next row.
      const run = Math.min(end - at, width - at % width);
      if (colour !== ".") {
        const path = `M${left + at % width} ${top + Math.floor(at / width)}h${run}v1h-${run}z`;
        paths.set(palette[colour!]!, (paths.get(palette[colour!]!) ?? "") + path);
      }
      at += run;
    }
  }
  const fills = [...paths];
  drawn.set(name, fills);
  return fills;
}

/** One picture from the art. "" draws nothing. */
export function Picture({ name }: { name: string }) {
  return name && draw(name).map(([colour, path]) => <path key={colour} fill={colour} d={path} />);
}
