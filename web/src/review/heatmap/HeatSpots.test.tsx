import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { HeatSpots } from "./HeatSpots";

afterEach(cleanup);

const spots = [{ x: 10, y: 10, r: 80, o: 0.5 }];

it("keeps the heat to the floor the map picture shows", () => {
  const { container } = render(<svg><HeatSpots layerKey="a" spots={spots} mask={{ href: "floor.png", rotation: 180 }} /></svg>);
  const kept = container.querySelector(".heat-spots > g");
  const mask = container.querySelector(`mask#${kept?.getAttribute("mask")?.slice(5, -1)}`);
  expect(mask?.querySelector("image")?.getAttribute("href")).toBe("floor.png");
});
