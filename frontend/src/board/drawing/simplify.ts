import type { GamePoint } from "@/maps";

/** Perpendicular distance from `p` to the segment `a`-`b`, squared. */
function distToSegmentSq(p: GamePoint, a: GamePoint, b: GamePoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq));
  const ex = a.x + t * dx - p.x;
  const ey = a.y + t * dy - p.y;
  return ex * ex + ey * ey;
}

/**
 * Ramer-Douglas-Peucker: the fewest points whose polyline stays within `tolerance` of the original. Keeps the first and
 * last point. Iterative, so a very long stroke cannot overflow the stack.
 */
export function simplifyPolyline(points: readonly GamePoint[], tolerance: number): GamePoint[] {
  if (points.length <= 2) return [...points];
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;
  const toleranceSq = tolerance * tolerance;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    let farthest = -1;
    let farthestSq = toleranceSq;
    for (let i = first + 1; i < last; i++) {
      const d = distToSegmentSq(points[i]!, points[first]!, points[last]!);
      if (d > farthestSq) {
        farthestSq = d;
        farthest = i;
      }
    }
    if (farthest !== -1) {
      keep[farthest] = true;
      stack.push([first, farthest], [farthest, last]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/**
 * Simplifies with `tolerance`, then loosens the tolerance until at most `maxPoints` remain. Each loosening works on the
 * previous result (far fewer points), so the cost stays close to one pass however wild the stroke is.
 */
export function simplifyStroke(
  points: readonly GamePoint[],
  tolerance: number,
  maxPoints: number,
): GamePoint[] {
  let current = simplifyPolyline(points, tolerance);
  let step = Math.max(tolerance, 1e-9);
  for (let i = 0; i < 16 && current.length > maxPoints; i++) {
    step *= 2;
    current = simplifyPolyline(current, step);
  }
  if (current.length > maxPoints) {
    // Pathological input: sample evenly, keeping the ends.
    const sampled: GamePoint[] = [];
    for (let i = 0; i < maxPoints; i++)
      sampled.push(current[Math.round((i * (current.length - 1)) / (maxPoints - 1))]!);
    current = sampled;
  }
  return current;
}

/** Flat `x, y, x, y...` as the BoardDoc stores a path. */
export function flattenPoints(points: readonly GamePoint[]): number[] {
  return points.flatMap((p) => [p.x, p.y]);
}

/** Rounds a game coordinate to a tenth of a unit: far below a screen pixel, and it keeps saved boards compact. */
export const roundCoord = (value: number): number => Math.round(value * 10) / 10;
