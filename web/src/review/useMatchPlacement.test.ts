import { expect, it } from "vitest";
import { placeMatch } from "./useMatchPlacement";

it("tries the top bar before the match has been measured", () => {
  expect(placeMatch(0, null)).toBe("header");
});

it("keeps the match in the top bar when it fits, down to the last pixel", () => {
  expect(placeMatch(900, 600)).toBe("header");
  expect(placeMatch(600, 600)).toBe("header");
});

it("moves the match above the tabs when the top bar is too narrow for it", () => {
  expect(placeMatch(599, 600)).toBe("bar");
  expect(placeMatch(0, 600)).toBe("bar");
});

it("keeps the match out of a slot that is not shown", () => {
  expect(placeMatch(0, null, false)).toBe("bar");
  expect(placeMatch(900, 600, false)).toBe("bar");
});
