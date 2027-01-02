import { expect, it } from "vitest";
import { suggestionsFor } from "./suggestions";

const eco = "What do they do on eco rounds?";

it("asks about the site that is highlighted", () => {
  expect(suggestionsFor(false, [], "C")).toEqual([
    "How do we get onto C against their setup?", "How do they hold C on defense?", eco,
  ]);
  expect(suggestionsFor(false, [])).toEqual([
    "How do we get onto B against their setup?", "How do they hold A on defense?", eco,
  ]);
  expect(suggestionsFor(true, [], "C")[0]).toBe(eco);
});

it("offers a question again only for another site", () => {
  const asked = [{ text: " how do they hold A on defense? " }];
  expect(suggestionsFor(false, asked, "A")).toEqual(["How do we get onto A against their setup?", eco]);
  expect(suggestionsFor(false, asked, "C")).toContain("How do they hold C on defense?");
});
