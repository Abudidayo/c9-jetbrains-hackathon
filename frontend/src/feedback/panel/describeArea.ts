import type { Point } from "@/contract/match-timeline";
import { calloutDisplayName, getMapById, nearestCallout } from "@/maps";

/**
 * A position is named after the nearest callout only when it is within this many game units of the callout point.
 *
 * Callouts are single points (centres of named areas), not outlines. On the 13 maps in the catalogue the typical gap
 * from a callout to its nearest neighbour is 1 100 to 1 900 units (median 1 745 on Ascent). A cut-off of 1 200 is
 * about two thirds of that typical gap: a point closer than that is clearly nearest to one callout, while a point
 * further out sits between areas (or outside any of them) and is left unnamed rather than guessed. Unnamed first
 * kills are counted by the analysis under "area not labelled" and shown in "What was left out".
 */
export const AREA_NAME_MAX_DISTANCE = 1200;

/** The `describeArea` option of `analyzeMatch`: the nearest callout's name, or null when none is close enough. */
export function describeArea(mapId: string, point: Point): string | null {
  const map = getMapById(mapId);
  if (!map) return null;
  const nearest = nearestCallout(map, point);
  if (!nearest || nearest.distance > AREA_NAME_MAX_DISTANCE) return null;
  const name = calloutDisplayName(nearest.callout);
  return name === "" ? null : name;
}
