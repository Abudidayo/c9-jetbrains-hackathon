import { render } from "@testing-library/react";
import { expect, test } from "vitest";
import type { MapProjection } from "../../map/projection";
import { HomieMarks, type Mark } from "./HomieMarks";

const view = { rotation: 0, project: point => point, unproject: point => point } as MapProjection;

test("little homie draws in its own colour, and a plan apart from what the match shows", () => {
  const { container } = render(
    <svg>
      <HomieMarks view={view} mapName="Invented" marks={[
        { shows: "cast", kind: "Arrow", points: [{ x: 1, y: 1 }, { x: 90, y: 90 }], label: null },
        { shows: "plan", kind: "Arrow", points: [{ x: 5, y: 5 }, { x: 200, y: 90 }], label: null },
        { shows: "plan", kind: "Text", points: [{ x: 5, y: 5 }], label: "Plan: Fade, Haunt" },
      ]} />
    </svg>,
  );
  const cast = container.querySelector('[data-homie-marks="cast"]');
  const plan = container.querySelector('[data-homie-marks="plan"]');
  expect(cast?.querySelector("[data-drawing=Arrow]")?.getAttribute("stroke")).toBe("var(--color-homie)");
  // The line and the whole head are drawn apart, so only the line is dashed.
  expect([...plan!.querySelectorAll("[data-drawing]")].map(mark => mark.getAttribute("data-drawing"))).toEqual(["Line", "Pen", "Text"]);
  expect(plan?.textContent).toBe("Plan: Fade, Haunt");
});

test("a label sits clear of what it names and of the label before it", () => {
  const ring = (label: string): Mark[] => [
    { shows: "place", kind: "Circle", points: [{ x: 300, y: 500 }, { x: 380, y: 500 }], label: null },
    { shows: "place", kind: "Text", points: [{ x: 300, y: 500 }], label },
  ];
  const { container } = render(<svg><HomieMarks view={view} mapName="Invented" marks={[...ring("B Site"), ...ring("B Main")]} /></svg>);
  const boxes = [...container.querySelectorAll("[data-drawing-label]")]
    .map(box => Number(box.getAttribute("y")) + Number(box.getAttribute("height")) / 2);
  // The ring's bottom is at 580.
  expect(boxes[0]).toBeGreaterThan(590);
  expect(boxes[1]).toBeGreaterThan(boxes[0] + 20);
});
