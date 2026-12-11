import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { MAP_SIZE } from "../../map/projection";
import { HeatSpots } from "./HeatSpots";

afterEach(cleanup);

const spots = [{ x: 10, y: 10, r: 80, o: 0.5 }];

it("keeps the heat to the floor the map picture shows", () => {
  const { container } = render(<svg><HeatSpots layerKey="a" spots={spots} mask={{ href: "floor.png", rotation: 90 }} /></svg>);
  const kept = container.querySelector(".heat-spots > g");
  const mask = container.querySelector(`mask#${kept?.getAttribute("mask")?.slice(5, -1)}`);
  expect(mask?.querySelector("image")?.getAttribute("href")).toBe("floor.png");
  expect(kept?.getAttribute("clip-path")).toBeNull();
});

it("keeps the heat to the map's square when there is no picture to show the floor", () => {
  const { container } = render(<svg><HeatSpots layerKey="a" spots={spots} /></svg>);
  const kept = container.querySelector(".heat-spots > g");
  expect(kept?.getAttribute("mask")).toBeNull();
  const clip = container.querySelector(`clipPath#${kept?.getAttribute("clip-path")?.slice(5, -1)}`);
  const square = clip?.querySelector("rect");
  expect([square?.getAttribute("x"), square?.getAttribute("y"), square?.getAttribute("width"), square?.getAttribute("height")])
    .toEqual(["0", "0", String(MAP_SIZE), String(MAP_SIZE)]);
});
