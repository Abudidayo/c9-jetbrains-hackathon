// Where the map's floor is, read from the map picture, so the screen answers a pointer only where heat is drawn. The
// heat is masked by the picture's opaque pixels, so the same pixels say where the floor is.

import { rotateNormalized, type Rotation } from "./orientation";
import { MAP_SIZE } from "./projection";

/** The opacity of each pixel of the map picture, before the map is turned, `size` pixels a side. */
export interface Floor {
  size: number;
  alpha: Uint8ClampedArray;
}

/** At least this opaque, a pixel of the picture is floor. A fainter edge of the picture carries almost no heat. */
const FLOOR_ALPHA = 128;
const READ_SIZE = 512;
const read = new WeakMap<HTMLImageElement, Floor | null>();

/** The floor of a loaded map picture, or null when the browser cannot read its pixels. Read once per picture. */
export function readFloor(image: HTMLImageElement): Floor | null {
  if (typeof CanvasRenderingContext2D === "undefined") return null;
  if (read.has(image)) return read.get(image)!;
  let floor: Floor | null = null;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = READ_SIZE;
    canvas.height = READ_SIZE;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (context) {
      context.drawImage(image, 0, 0, READ_SIZE, READ_SIZE);
      const pixels = context.getImageData(0, 0, READ_SIZE, READ_SIZE).data;
      const alpha = new Uint8ClampedArray(READ_SIZE * READ_SIZE);
      for (let index = 0; index < alpha.length; index++) alpha[index] = pixels[index * 4 + 3];
      floor = { size: READ_SIZE, alpha };
    }
  } catch {
    floor = null;
  }
  read.set(image, floor);
  return floor;
}

/**
 * Whether a point on the board, in map units, is where heat is drawn: on the picture's floor as the map is turned, or,
 * when the browser cannot read the picture's pixels, anywhere on the map's square. Without a picture no heat is drawn,
 * so the screen does not ask.
 */
export function onFloor(point: { x: number; y: number }, floor: Floor | null, rotation: Rotation): boolean {
  if (point.x < 0 || point.y < 0 || point.x >= MAP_SIZE || point.y >= MAP_SIZE) return false;
  if (!floor) return true;
  // A half turn is its own inverse, so turning the board point the same way finds it on the picture.
  const { nx, ny } = rotateNormalized({ nx: point.x / MAP_SIZE, ny: point.y / MAP_SIZE }, rotation);
  const column = Math.min(floor.size - 1, Math.max(0, Math.floor(nx * floor.size)));
  const row = Math.min(floor.size - 1, Math.max(0, Math.floor(ny * floor.size)));
  return floor.alpha[row * floor.size + column] >= FLOOR_ALPHA;
}

// VALORANT's unzoomed 16:9 horizontal angle. The feed has travel, not camera yaw.
// Stop rays at holes in the minimap. Its silhouette cannot resolve height, smoke or doors.
export function travelCone(origin: { x: number; y: number }, angle: number, floor: Floor, rotation: Rotation) {
  const points = [`${origin.x},${origin.y}`];
  const angleWidth = 103;
  const steps = 40;
  const step = MAP_SIZE / floor.size;
  for (let i = 0; i <= steps; i++) {
    const ray = angle + (i / steps - .5) * angleWidth * Math.PI / 180;
    const dx = Math.cos(ray) * step;
    const dy = Math.sin(ray) * step;
    let { x, y } = origin;
    // The first gap or map boundary ends the ray, regardless of distance.
    while (onFloor({ x: x + dx, y: y + dy }, floor, rotation)) {
      x += dx;
      y += dy;
    }
    points.push(`${x.toFixed(2)},${y.toFixed(2)}`);
  }
  return points.join(" ");
}
