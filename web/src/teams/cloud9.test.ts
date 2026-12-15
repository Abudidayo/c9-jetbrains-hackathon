import { describe, expect, it } from "vitest";
import { homeTeamIn } from "./cloud9";

// Invented IDs. The team names are public.
const cloud9 = { id: "invented-c9", name: "Cloud9" };
const liquid = { id: "invented-tl", name: "Team Liquid" };
const sentinels = { id: "invented-sen", name: "Sentinels" };

describe("homeTeamIn (D-040)", () => {
  it("picks Cloud9 over a saved team when Cloud9 is one of the teams", () => {
    expect(homeTeamIn([liquid, cloud9], liquid.id)).toBe(cloud9);
    expect(homeTeamIn([liquid, { id: "invented-c9-short", name: "C9" }], liquid.id)?.name).toBe("C9");
  });

  it.each(["Cloud9 GC", "C9 GC", "Cloud9 Game Changers"])("recognises %s and prefers the main roster when both play", name => {
    const gc = { id: "invented-gc", name };
    expect(homeTeamIn([gc, liquid], liquid.id)).toBe(gc);
    expect(homeTeamIn([gc, cloud9], null)).toBe(cloud9);
  });

  it("keeps the saved team when neither team is Cloud9", () => {
    expect(homeTeamIn([liquid, sentinels], sentinels.id)).toBe(sentinels);
  });

  it("finds no home team when neither team is Cloud9 or the saved team", () => {
    expect(homeTeamIn([liquid, sentinels], "invented-other")).toBeUndefined();
    expect(homeTeamIn([liquid, sentinels], null)).toBeUndefined();
  });

  it("ignores a Cloud9 with no ID", () => {
    expect(homeTeamIn([{ id: " ", name: "Cloud9" }, liquid], liquid.id)).toBe(liquid);
  });
});
