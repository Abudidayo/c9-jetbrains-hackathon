import { cleanup, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { useFaceCard } from "./faceCard";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function Map() {
  const card = useRef<HTMLDivElement>(null);
  const map = useRef<HTMLDivElement>(null);
  useFaceCard(card, map, true);
  return (
    <div ref={map} className="map">
      <svg><g className="map-player-top"><foreignObject /></g></svg>
      <div ref={card} className="card" />
    </div>
  );
}

it("keeps a face's card inside the window when the map reaches past its top, as at a large browser zoom", () => {
  // An invented window 640 by 360 pixels, scrolled so the map starts 200 pixels above it, with a face near its top.
  vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(640);
  vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(360);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(120);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(90);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this.classList.contains("map")) return new DOMRect(0, -200, 600, 600);
    if (this.tagName === "foreignObject") return new DOMRect(300, 4, 18, 18);
    return new DOMRect();
  });
  const { container } = render(<Map />);
  const card = container.querySelector<HTMLElement>(".card")!;
  // Beside the face, as always, and all of it in the window.
  expect(card.dataset.side).toBe("right");
  expect(parseFloat(card.style.top) - 200).toBeGreaterThanOrEqual(0);
  expect(parseFloat(card.style.left)).toBe(326);
});
