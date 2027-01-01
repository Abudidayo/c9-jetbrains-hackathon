import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { heatTables } from "./heatDrawing";
import { HeatSpots } from "./HeatSpots";

afterEach(cleanup);

const spots = [{ x: 10, y: 10, r: 80, o: 0.5 }];

it("keeps the heat to the floor the map picture shows", () => {
  const { container } = render(
    <svg><HeatSpots layerKey="a" tone="coach" spots={spots} mask={{ href: "floor.png", rotation: 180 }} /></svg>);
  const kept = container.querySelector(".heat-spots > g");
  const mask = container.querySelector(`mask#${kept?.getAttribute("mask")?.slice(5, -1)}`);
  expect(mask?.querySelector("image")?.getAttribute("href")).toBe("floor.png");
});

it("draws the heat in the colours of whose heat it is", () => {
  const draw = (tone: "coach" | "opponent" | "neutral") => render(
    <svg><HeatSpots layerKey="a" tone={tone} spots={spots} mask={{ href: "floor.png", rotation: 0 }} /></svg>,
  ).container.querySelector("feFuncR")?.getAttribute("tableValues");
  expect(draw("coach")).toBe(heatTables("coach").r);
  expect(draw("opponent")).toBe(heatTables("opponent").r);
  expect(draw("neutral")).toBe(heatTables("neutral").r);
  expect(new Set([heatTables("coach").r, heatTables("opponent").r, heatTables("neutral").r]).size).toBe(3);
});
