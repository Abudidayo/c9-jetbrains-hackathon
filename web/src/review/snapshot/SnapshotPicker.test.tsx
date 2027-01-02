import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MAP_LABEL, SnapshotPicker } from "./SnapshotPicker";

// Invented parts of a review: two players' small heat maps.
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function part(label: string, player: string) {
  const element = document.createElement("div");
  element.setAttribute("data-snapshot-part", JSON.stringify({ part: "heat_player", player_id: player }));
  element.setAttribute("data-snapshot-label", label);
  return element;
}

it("takes the part outlined with Enter, even when another part came before it meanwhile", () => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 100));
  const review = document.createElement("div");
  review.append(part("Heatmap: Ann", "ann"), part("Heatmap: Cy", "cy"));
  document.body.append(review);
  const take = vi.fn();
  render(<SnapshotPicker mapArea={() => null} review={() => review} take={take} cancel={() => {}} />);
  fireEvent.keyDown(document.body, { key: "Tab" });
  fireEvent.keyDown(document.body, { key: "Tab" });
  expect(document.querySelector(".snapshot-outline")).toHaveAttribute("data-label", "Heatmap: Cy");
  // An answer arrives and puts a warning that can be taken before the players.
  review.prepend(part("Warning", "none"));
  fireEvent.keyDown(document.body, { key: "Enter" });
  expect(take).toHaveBeenCalledTimes(1);
  expect(take.mock.calls[0][0]).toEqual({ part: "heat_player", player_id: "cy" });
  // Tab goes on from the part outlined, to the Cancel button after the last part.
  fireEvent.keyDown(document.body, { key: "Tab" });
  expect(document.activeElement).toHaveTextContent("Cancel");
  review.remove();
});

it("takes no box when the map zoomed under the drag, and picking goes on", () => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 600, 600));
  const area = document.createElement("div");
  area.innerHTML = '<svg class="map-board" viewBox="0 0 1024 1024"></svg>';
  document.body.append(area);
  const board = area.querySelector(".map-board")!;
  const take = vi.fn();
  render(<SnapshotPicker mapArea={() => area} review={() => area} take={take} cancel={() => {}} />);
  const at = (x: number, y: number) => ({ pointerId: 1, button: 0, clientX: x, clientY: y });
  fireEvent.pointerDown(board, at(100, 100));
  fireEvent.pointerMove(document, at(150, 150));
  // The person followed zooms in on the other side of the map.
  board.setAttribute("viewBox", "700 300 170 170");
  fireEvent.pointerMove(document, at(250, 250));
  fireEvent.pointerUp(document, at(250, 250));
  expect(take).not.toHaveBeenCalled();
  expect(document.querySelector(".snapshot-box")).toBeNull();
  // A new drag on the map as it is now takes its box.
  fireEvent.pointerDown(board, at(100, 100));
  fireEvent.pointerMove(document, at(300, 300));
  fireEvent.pointerUp(document, at(300, 300));
  expect(take).toHaveBeenCalledTimes(1);
  area.remove();
});

it("outlines the map again when the part outlined is gone, so the frame never names another part and Enter takes the map", async () => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 100));
  const area = document.createElement("div");
  area.innerHTML = '<svg class="map-board" viewBox="0 0 1024 1024"></svg>';
  const review = document.createElement("div");
  review.append(area, part("Heatmap: Ann", "ann"), part("Heatmap: Cy", "cy"));
  document.body.append(review);
  const take = vi.fn();
  render(<SnapshotPicker mapArea={() => area} review={() => review} take={take} cancel={() => {}} />);
  fireEvent.keyDown(document.body, { key: "Tab" });
  expect(document.querySelector(".snapshot-outline")).toHaveAttribute("data-label", "Heatmap: Ann");
  // The person followed shows the other team: other players' maps take the same places.
  review.querySelectorAll("[data-snapshot-part]").forEach((element) => element.remove());
  review.append(part("Heatmap: Bo", "bo"), part("Heatmap: Di", "di"));
  await waitFor(() => expect(document.querySelector(".snapshot-outline")).toHaveAttribute("data-label", MAP_LABEL));
  fireEvent.keyDown(document.body, { key: "Enter" });
  expect(take).toHaveBeenCalledTimes(1);
  expect(take.mock.calls[0][0]).toEqual({ part: "map" });
  review.remove();
});
