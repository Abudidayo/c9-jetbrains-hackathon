import { describe, expect, it } from "vitest";
import { calloutDisplayName, getMapById } from "@/maps";
import { AREA_NAME_MAX_DISTANCE, describeArea } from "./describeArea";
import { sampleMatch } from "./testSupport";

const map = getMapById(sampleMatch.match.map.id ?? "")!;

/** The callout furthest from all others, so a point near it cannot be nearer to a different callout. */
function mostIsolatedCallout() {
  const gap = (c: (typeof map.callouts)[number]) =>
    Math.min(...map.callouts.filter((o) => o !== c).map((o) => Math.hypot(o.x - c.x, o.y - c.y)));
  return [...map.callouts].sort((a, b) => gap(b) - gap(a))[0]!;
}

describe("describeArea", () => {
  const mapId = map.id;
  const callout = mostIsolatedCallout();
  const at = (distance: number) => ({ x: callout.x + distance, y: callout.y });

  it("names a point after the nearest callout", () => {
    expect(describeArea(mapId, at(0))).toBe(calloutDisplayName(callout));
  });

  it("names a point up to the distance limit and leaves a farther one unnamed", () => {
    expect(describeArea(mapId, at(AREA_NAME_MAX_DISTANCE))).toBe(calloutDisplayName(callout));
    expect(describeArea(mapId, at(AREA_NAME_MAX_DISTANCE + 1))).toBeNull();
    expect(describeArea(mapId, at(AREA_NAME_MAX_DISTANCE * 3))).toBeNull();
  });

  it("names nothing on a map it does not know", () => {
    expect(describeArea("no-such-map", at(0))).toBeNull();
  });

  it("stays under the typical gap between neighbouring callouts, so it never reaches across areas", () => {
    expect(AREA_NAME_MAX_DISTANCE).toBeLessThan(1745); // median nearest-neighbour gap on Ascent
  });
});
