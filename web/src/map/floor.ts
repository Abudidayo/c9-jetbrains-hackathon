// Where the map's floor is, read from the map picture, so the screen answers a pointer only where heat is drawn. The
// heat is masked by the picture's opaque pixels, so the same pixels say where the floor is.

import { rotateNormalized, turnedBack, type Rotation } from "./orientation";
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
  // Turning the board point back finds it on the picture.
  const { nx, ny } = rotateNormalized({ nx: point.x / MAP_SIZE, ny: point.y / MAP_SIZE }, turnedBack(rotation));
  const column = Math.min(floor.size - 1, Math.max(0, Math.floor(nx * floor.size)));
  const row = Math.min(floor.size - 1, Math.max(0, Math.floor(ny * floor.size)));
  return floor.alpha[row * floor.size + column] >= FLOOR_ALPHA;
}

/**
 * A cone of sight from `origin` on the board, as polygon vertices: `rays` rays spread evenly over `width` degrees
 * around `angle` (radians, on the board). Each ray stops at the first step off the floor, so walls and the map's edge
 * end it, and the cone shows through a doorway but not through the wall beside it. With `reach`, no ray goes further.
 * Without a floor to read, only the map's square and `reach` end the rays. The minimap's silhouette cannot resolve
 * height, smoke or doors.
 */
export function sightPolygon({ origin, angle, width, floor, rotation, rays = 40, reach = Infinity }: {
  origin: { x: number; y: number }; angle: number; width: number; floor: Floor | null; rotation: Rotation;
  rays?: number; reach?: number;
}) {
  if (!onFloor(origin, floor, rotation)) return [];
  const points = [origin];
  const step = MAP_SIZE / (floor?.size ?? 512);
  const most = Math.floor(Math.min(reach, 2 * MAP_SIZE) / step);
  for (let i = 0; i <= rays; i++) {
    const ray = angle + (i / rays - .5) * width * Math.PI / 180;
    const dx = Math.cos(ray) * step;
    const dy = Math.sin(ray) * step;
    let { x, y } = origin;
    for (let taken = 0; taken < most && onFloor({ x: x + dx, y: y + dy }, floor, rotation); taken++) {
      x += dx;
      y += dy;
    }
    points.push({ x, y });
  }
  return points;
}

export function polygonPoints(points: ReturnType<typeof sightPolygon>) {
  return points.map(({ x, y }) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
}

export function sightCone(options: Parameters<typeof sightPolygon>[0]) {
  return polygonPoints(sightPolygon(options));
}

// VALORANT's unzoomed 16:9 horizontal angle. The feed has travel, not camera yaw.
// The first gap or map boundary ends a ray, regardless of distance.
export function travelCone(origin: { x: number; y: number }, angle: number, floor: Floor, rotation: Rotation) {
  return sightCone({ origin, angle, width: 103, floor, rotation });
}
