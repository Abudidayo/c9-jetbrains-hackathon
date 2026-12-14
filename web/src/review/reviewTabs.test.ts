import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

// jsdom does no layout, so these guard the stylesheet rules the browser check relies on: on a screen too narrow for
// all five tabs (320px), the row scrolls sideways, so a coach can still reach Evaluations.
const css = readFileSync(resolve(process.cwd(), "src/review/review.css"), "utf8");
const rule = (selector: string) => {
  const match = css.match(new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`));
  return match?.[1] ?? "";
};

it("lets the review tab row scroll sideways when the tabs don't fit", () => {
  expect(rule(".review-tabs")).toMatch(/overflow-x:\s*auto/);
});

it("never lets a tab shrink or wrap its name to squeeze into a narrow row", () => {
  const button = rule(".review-tabs button");
  expect(button).not.toMatch(/min-width:\s*0/);
  expect(button).not.toMatch(/white-space:\s*normal/);
  expect(button).not.toMatch(/flex-shrink:\s*[1-9]/);
});
