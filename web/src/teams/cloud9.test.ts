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
