// @vitest-environment node
import { describe, expect, it } from "vitest";
import { staleOutputs } from "./gen-types.ts";

describe("generated contract types", () => {
  it("are up to date with contract/*.schema.json (fix: npm run gen:types)", async () => {
    expect(await staleOutputs()).toEqual([]);
  });
});
