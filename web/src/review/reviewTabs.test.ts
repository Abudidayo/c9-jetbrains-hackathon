import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

// jsdom does no layout, so these guard the stylesheet rules the browser check relies on: on a screen too narrow for
// all five tabs (320px), the row scrolls sideways, so a coach can still reach Evaluations.
const css = readFileSync(resolve(process.cwd(), "src/review/review.css"), "utf8");

/** Every rule in the stylesheet, media queries included, whose selector list names `selector` exactly. */
function declarationsFor(selector: string) {
  const blocks: string[] = [];
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = match[1].replace(/\/\*[\s\S]*?\*\//g, "").split(",").map((part) => part.trim());
    if (selectors.includes(selector)) blocks.push(match[2]);
  }
  return blocks;
}

it("lets the review tab row scroll sideways at every width", () => {
  const rules = declarationsFor(".review-tabs");
  expect(rules.some((rule) => /overflow-x:\s*auto/.test(rule))).toBe(true);
  // No rule, in a narrow-screen query or anywhere else, may take the scroll away again.
  for (const rule of rules) {
    expect(rule).not.toMatch(/overflow(-x)?:\s*(hidden|clip|visible)/);
  }
});

it("never lets a tab shrink or wrap its name to squeeze into a narrow row", () => {
  for (const rule of declarationsFor(".review-tabs button")) {
    expect(rule).not.toMatch(/min-width:\s*0/);
    expect(rule).not.toMatch(/white-space:\s*normal/);
    expect(rule).not.toMatch(/flex-shrink:\s*[1-9]/);
  }
});
