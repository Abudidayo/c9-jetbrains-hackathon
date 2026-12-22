import { render } from "@testing-library/react";
import { expect, test } from "vitest";
import type { MapProjection } from "../../map/projection";
import { HomieMarks } from "./HomieMarks";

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
  expect(plan?.querySelectorAll("[data-drawing]")).toHaveLength(2);
  expect(plan?.textContent).toBe("Plan: Fade, Haunt");
});
