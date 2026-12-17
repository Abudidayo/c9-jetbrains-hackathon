// @ts-check
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { serviceRules } from "./serviceRules.js";

const repo = join(dirname(fileURLToPath(import.meta.url)), "../..");

/** A constant as the service's file writes it: `FULL_BUY_FROM = 17_500` or `PISTOL_ROUNDS = (1, 13)`. */
function serviceValue(/** @type {string} */ file, /** @type {string} */ constant) {
  const source = readFileSync(join(repo, file), "utf8");
  const found = source.match(new RegExp(`^${constant} = (.+?)(?:\\s+#.*)?$`, "m"));
  if (!found) return undefined;
  const numbers = found[1].replace(/_/g, "").match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  return found[1].trim().startsWith("(") || found[1].trim().startsWith("[") ? numbers : numbers[0];
}

it.each(serviceRules)("knows the service's $constant as it is now", ({ constant, file, value }) => {
  // When this fails, the service changed the rule: update eslint-rules/serviceRules.js to its new value, so the lint
  // keeps catching copies of it in the web app.
  expect(serviceValue(file, constant), `${constant} in ${file}`).toEqual(value);
});
