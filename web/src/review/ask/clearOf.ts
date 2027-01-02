type Point = { x: number; y: number };
type Box = { left: number; top: number; right: number; bottom: number };

/** Space kept between little homie, the map's edges and the map's controls. */
export const margin = 8;
/** How far a state's bubble rises above little homie. */
export const bubble = 28;
/** The browser draws a place up to a fraction of a pixel off, so a place this close to clear is clear. */
const rounding = .5;

/**
 * The place nearest to `at` where a dock of this size covers none of the controls, inside the map. `at` is the dock's
 * top left corner. A map with no such place leaves it at `at`.
 */
export function clearOf(at: Point, dock: { width: number; height: number }, controls: Box[], map: Box): Point {
  // Where the dock's corner may not be, for each control.
  const taken = controls.map(({ left, top, right, bottom }) => ({
    left: left - margin - dock.width, right: right + margin, top: top - margin - dock.height, bottom: bottom + margin + bubble,
  }));
  const clear = ({ x, y }: Point) => !taken.some((area) => x > area.left + rounding && x < area.right - rounding
    && y > area.top + rounding && y < area.bottom - rounding);
  if (clear(at)) return at;
  const inside = (value: number, low: number, high: number) => value >= low + margin && value <= high - margin;
  const xs = [at.x, ...taken.flatMap(({ left, right }) => [left, right])].filter((x) => inside(x, map.left, map.right - dock.width));
  const ys = [at.y, ...taken.flatMap(({ top, bottom }) => [top, bottom])].filter((y) => inside(y, map.top, map.bottom - dock.height));
  const away = ({ x, y }: Point) => Math.hypot(x - at.x, y - at.y);
  return xs.flatMap((x) => ys.map((y) => ({ x, y }))).filter(clear).sort((a, b) => away(a) - away(b))[0] ?? at;
}
