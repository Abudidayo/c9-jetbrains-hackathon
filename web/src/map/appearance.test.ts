import { afterEach, expect, it, vi } from "vitest";
import { defaultAppearance, storedAppearance } from "./appearance";

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

it("keeps each remembered choice that is still a choice, and the default for the rest", () => {
  localStorage.setItem("scouter.appearance", JSON.stringify({ movement: "routes", icons: "huge", nameplates: "yes" }));
  expect(storedAppearance()).toEqual({ ...defaultAppearance, movement: "routes" });
});

it.each(["not json", "null", "[1]"])("uses the default look when the browser holds %s", stored => {
  localStorage.setItem("scouter.appearance", stored);
  expect(storedAppearance()).toEqual(defaultAppearance);
});

it("uses the default look when the browser's storage can't be read", () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("Blocked."); });
  expect(storedAppearance()).toEqual(defaultAppearance);
});

it("keeps the map's names off for a coach who turned them off before there were four choices", () => {
  localStorage.setItem("scouter.appearance", JSON.stringify({ areaNames: false }));
  expect(storedAppearance()).toEqual({ ...defaultAppearance, callouts: "off" });
  localStorage.setItem("scouter.appearance", JSON.stringify({ areaNames: true }));
  expect(storedAppearance()).toEqual(defaultAppearance);
});
