import type { Page } from "@playwright/test";

/**
 * Invented long names, swapped into every answer from the service so each screen is checked with the longest names
 * a coach will meet: a long team name with a shared prefix, a full-length single-word player name (Riot IDs allow 16
 * characters) and a long map name. Most layout findings needed exactly this (PRs #31, #41, #45, #66, #67).
 */
export const longNames: Record<string, string> = {
  "Cloud9": "Cloud9 Blue Academy Development Squad",
  "Team Liquid": "Team Liquid Brazil Challengers Academy",
  "Kite": "Kiteflyingchamps",
  "Fern": "Fernandezgarcias",
};

/** Only the names in lists: the review needs the real map name to find the map's shape. */
const longMapName = "Ascent Overgrown Practice Range";

function swap(value: unknown, mapToo: boolean): unknown {
  if (typeof value === "string") {
    let text = value;
    for (const [short, long] of Object.entries(longNames)) {
      text = text.replace(new RegExp(`\\b${short}\\b`, "g"), long);
    }
    return text;
  }
  if (Array.isArray(value)) return value.map((item) => swap(item, mapToo));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [
      key,
      // IDs are kept: only what the coach reads changes.
      key === "id" || key.endsWith("_id") || key.endsWith("_ids") ? item
        : mapToo && key === "map" && item === "Ascent" ? longMapName
          : swap(item, mapToo),
    ]));
  }
  return value;
}

/** Requests to the service, not the app's own modules under /src/api/. */
export const serviceRequest = (url: URL) => url.pathname.startsWith("/api/");

/** Route every service answer through the long-name swap. */
export async function useLongNames(page: Page) {
  await page.route(serviceRequest, async (route) => {
    const response = await route.fetch();
    const type = response.headers()["content-type"] ?? "";
    if (!type.includes("application/json")) return route.fulfill({ response });
    const url = new URL(route.request().url());
    // Lists (Library, My team, the Heatmap game picker) get the long map name too.
    const mapToo = !/^\/api\/games\/[^/]+(?:\/|$)/.test(url.pathname);
    const body = swap(await response.json(), mapToo);
    return route.fulfill({ response, json: body });
  });
}
