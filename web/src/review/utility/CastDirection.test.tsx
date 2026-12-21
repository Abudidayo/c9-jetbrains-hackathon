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

it("uses Bind's own scale for a centred deployment", () => {
  const bind = getMapByName("Bind")!;
  expect(Math.abs(bind.xMultiplier)).toBe(0.000059);
  const view = mapProjection(bind, "attacker");
  const centre = view.unproject({ x: MAP_SIZE / 2, y: MAP_SIZE / 2 });
  const { container } = render(<svg><CastDirection cast={{ ...cast, cast_position: centre }} view={view} /></svg>);
  expect(drawnReach(container)).toBeCloseTo(6000 * 0.000059 * MAP_SIZE, 6);
});

it("keeps the arrowhead inside the board when the possible reach from A Tree runs past its edge", () => {
  const tree = ascent.callouts.find(place => place.region === "Tree" && place.superRegion === "A")!;
  for (const side of ["attacker", "defender"] as const) {
    const view = mapProjection(ascent, side);
    const from = view.project(tree);
    const toEdge = side === "attacker" ? MAP_SIZE - from.x : from.x;
    const { container, unmount } = render(<svg><CastDirection view={view}
      cast={{ ...cast, cast_position: tree, cast_direction: { x: 1, y: 0 } }} /></svg>);
    expect(drawnReach(container)).toBeLessThanOrEqual(toEdge);
    expect(drawnReach(container)).toBeGreaterThan(toEdge - 16);
    expect(screen.getByRole("img", { name: /map edge/ })).toBeVisible();
    unmount();
  }
});
