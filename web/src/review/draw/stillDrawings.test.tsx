import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { getMapByName } from "../../map";
import { mapProjection } from "../../map/projection";
import { BoardScaleContext } from "../../map/zoom";
import { StillDrawings } from "./CoachDrawings";
import { labelPlate } from "./drawingGeometry";
import type { Drawing } from "./drawings";

// Invented drawings on a snapshot's picture. The board units per pixel are those of a box about half the live map's
// height, drawn into a picture 260 pixels high.
const view = mapProjection(getMapByName("Ascent")!, "attacker");
const text = (id: string, label: string, x: number, y: number): Drawing =>
  ({ id, kind: "Text", label, colour: "White", size: "Thin", points: [view.unproject({ x, y })] });
const narrow = { x: 590, y: 100, width: 140, height: 560 };
const unit = narrow.height / 260;

afterEach(cleanup);

function picture(drawings: Drawing[], visible = narrow) {
  return render(
    <svg>
      <BoardScaleContext value={{ unit, zoom: 1, mark: 1, visible }}>
        <StillDrawings drawings={drawings} view={view} mapName={null} picture />
      </BoardScaleContext>
    </svg>,
  );
}

/** Each label's box on the board: where the picture lets its words show. */
function boxes(container: HTMLElement) {
  return [...container.querySelectorAll("foreignObject")].map(label => {
    const scale = Number(/scale\(([\d.]+)\)/.exec(label.getAttribute("transform")!)![1]);
    const x = Number(label.getAttribute("x"));
    const y = Number(label.getAttribute("y"));
    return { x, y, right: x + Number(label.getAttribute("width")) * scale, bottom: y + Number(label.getAttribute("height")) * scale };
  });
}

it("keeps words that reach past a box's edge whole inside the picture", () => {
  // Written to the left of its point, as on the right half of the map, so most of it is left of the box.
  const words = text("a", "DO NOT PUSH", 660, 300);
  const [box] = boxes(picture([words]).container);
  expect(box.x).toBeGreaterThanOrEqual(narrow.x);
  expect(box.right).toBeLessThanOrEqual(narrow.x + narrow.width + 0.001);
  // On the whole live map its plate starts left of the box, which cut "DO NOT" off.
  expect(labelPlate(words as Drawing & { label: string }, view.project(words.points[0]), unit).x).toBeLessThan(narrow.x);
});

it("moves words apart that would cover one another in a smaller picture", () => {
  const whole = { x: 0, y: 0, width: 1024, height: 1024 };
  const [first, second] = boxes(picture([text("a", "DO NOT PUSH", 300, 300), text("b", "WAIT HERE", 300, 306)], whole).container);
  // The second label's words start below the first label's.
  const centre = (box: typeof first) => (box.y + box.bottom) / 2;
  expect(centre(second) - centre(first)).toBeGreaterThan(8 * unit);
});
