import { expect, test } from "vitest";
import { MAP_SIZE } from "../../map/projection";
import type { MapProjection } from "../../map/projection";
import type { Mark } from "./homieDrawings";
import { drawingPose, feet, walkingPose } from "./pose";

const view = { rotation: 0, project: point => point, unproject: point => point } as MapProjection;
const arrow = (x: number, y: number, toX: number, toY: number): Mark =>
  ({ shows: "cast", kind: "Arrow", points: [{ x, y }, { x: toX, y: toY }], label: null });
const sideAt = (mark: Mark, cameFrom = { x: 512, y: 512 }) => drawingPose(mark.points.at(-1)!, cameFrom, [mark], 1, view, 1);

test("it faces the way it walks", () => {
  expect(walkingPose({ x: 500, y: 100 }, { x: 200, y: 100 }).side).toBe("left");
  expect(walkingPose({ x: 200, y: 100 }, { x: 500, y: 100 }).side).toBeUndefined();
});

test("its body is off the arrow it draws", () => {
  // Drawn towards the right, the arrow lies on the left of its head, and the other way round.
  expect(sideAt(arrow(300, 500, 400, 500)).side).toBeUndefined();
  expect(sideAt(arrow(500, 500, 400, 500)).side).toBe("left");
});

test("it stays on the map at every edge", () => {
  for (const [x, y] of [[4, 500], [1020, 500], [500, 60], [500, 1020], [4, 1020], [1020, 60]]) {
    const { side, name } = sideAt(arrow(512, 512, x, y));
    const body = { left: side?.endsWith("left") ? -52 : 0, right: side?.endsWith("left") ? 0 : 52 };
    expect(x + body.left).toBeGreaterThanOrEqual(-10);
    expect(x + body.right).toBeLessThanOrEqual(MAP_SIZE + 10);
    expect(y + name.y).toBeGreaterThanOrEqual(0);
    expect(y + name.y + 20).toBeLessThanOrEqual(MAP_SIZE);
  }
  expect(feet({ x: 0, y: 0 }, 1)).toEqual({ x: 40, y: 68 });
});

test("it leaves the label of a sideways arrow in view", () => {
  // The label is under the arrow and reads to the right: past the head of the first arrow, and beside that of the second.
  for (const [toX, stands] of [[520, "above"], [380, "left"]] as const) {
    const mark = arrow(450, 500, toX, 505);
    const label: Mark = { shows: "cast", kind: "Text", points: [{ x: 450, y: 500 }], label: "Killjoy: Nanoswarm" };
    const { side, name } = drawingPose(mark.points[1], { x: 300, y: 500 }, [mark, label], 2, view, 1);
    expect(side).toContain(stands);
    expect(name.y).toBeLessThan(0);
  }
});
