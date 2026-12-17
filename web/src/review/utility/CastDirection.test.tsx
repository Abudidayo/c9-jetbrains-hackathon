import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { getMapByName } from "../../map";
import { MAP_SIZE, mapProjection } from "../../map/projection";
import { CastDirection } from "./CastDirection";

// Invented casts on Ascent, whose picture spans 0.00007 of its width per game centimetre.
const ascent = getMapByName("Ascent")!;
const cast = { ability_id: "toxic-screen", cast_position: { x: 1200, y: -4200 }, cast_direction: { x: 0.6, y: -0.8 } };
afterEach(cleanup);

function drawnReach(container: HTMLElement) {
  const d = container.querySelector(".cast-direction path")!.getAttribute("d")!;
  return Number(d.match(/^M0 0H(.+)$/)![1]);
}

it("draws a Toxic Screen out to its full 60 metres, 6000 game centimetres, on the map's own scale", () => {
  expect(Math.abs(ascent.xMultiplier)).toBe(0.00007);
  for (const side of ["attacker", "defender"] as const) {
    for (const aim of [{ x: 0.6, y: -0.8 }, { x: 0, y: 3 }, { x: -0.02, y: 0 }]) {
      const { container, unmount } = render(
        <svg><CastDirection cast={{ ...cast, cast_direction: aim }} view={mapProjection(ascent, side)} /></svg>);
      // 6000 cm x 0.00007 of the picture per cm x 1024 map units across the picture.
      expect(drawnReach(container)).toBeCloseTo(6000 * 0.00007 * MAP_SIZE, 6);
      expect(drawnReach(container)).toBeCloseTo(430.08, 6);
      unmount();
    }
  }
});

it("ends the line 60 metres from where Viper stood, along her aim", () => {
  const view = mapProjection(ascent, "attacker");
  const { container } = render(<svg><CastDirection cast={cast} view={view} /></svg>);
  const from = view.project(cast.cast_position);
  const to = view.project({ x: 1200 + 0.6 * 6000, y: -4200 - 0.8 * 6000 });
  const angle = Math.atan2(to.y - from.y, to.x - from.x) * 180 / Math.PI;
  expect(screen.getByRole("img", { name: "Toxic Screen cast direction and longest possible reach, estimated" }))
    .toHaveAttribute("transform", `translate(${from.x} ${from.y}) rotate(${angle})`);
  expect(drawnReach(container)).toBeCloseTo(Math.hypot(to.x - from.x, to.y - from.y), 6);
});
