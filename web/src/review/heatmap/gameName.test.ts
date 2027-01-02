import { expect, it } from "vitest";
import { inventedGame } from "../../api/fixtures";
import { dayOf } from "./gameName";

it("reads a time without a zone as UTC, as the Library does, wherever the coach is", () => {
  const zone = process.env.TZ;
  process.env.TZ = "Asia/Tokyo";
  try {
    expect(new Date("2030-01-02T00:30:00").getUTCDate()).toBe(1);
    expect(dayOf({ ...inventedGame, started_at: "2030-01-02T00:30:00" })).toBe("2 Jan 2030");
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});
