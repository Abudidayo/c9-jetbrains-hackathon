import { describe, expect, it } from "vitest";
import type { components } from "../../api/schema";
import { countedOverText, placeDetail, placeLabel, notUsedText, timeText, timeCountText, usedText } from "./utilityText";

type UsualTime = components["schemas"]["UsualTime"];
type Count = components["schemas"]["UtilityCount"];

const time = (from_seconds: number, to_seconds: number, covers: UsualTime["covers"] = "middle_half"): UsualTime => (
  { from_seconds, to_seconds, covers, uses_timed: 4, uses_in_range: 2 }
);
const rounds = (count: number) => Array.from({ length: count }, (_, i) => ({ game_id: "invented", round_number: i + 1 }));
const count = (used: number, played: number, unknown: number[] = []): Count => ({
  rounds_played: rounds(played), rounds_used: rounds(used), use_count: used, parts: [], usual_time: null, uses_untimed: 0,
  places: [], rounds_unknown: unknown.map((round_number) => ({ game_id: "invented", round_number })),
});

describe("timeText", () => {
  it("reads like the in-game timer, after the barriers drop", () => {
    expect(timeText(time(0, 20))).toBe("usually between 0:00 and 0:20");
    expect(timeText(time(65, 90))).toBe("usually between 1:05 and 1:30");
    expect(timeText(time(0, 5, "all"))).toBe("between 0:00 and 0:05");
    expect(timeText(time(5, 5, "all"))).toBe("at 0:05");
  });

  it("says how long before the barriers drop for uses in the buy phase", () => {
    // Casts at -20, -15, -10 and -5 seconds: the service's middle half is -20 to -10.
    expect(timeText(time(-20, -10))).toBe("usually between 20 and 10 seconds before the barriers drop");
    expect(timeText(time(-5, 15))).toBe("usually from 5 seconds before the barriers drop to 0:15");
    expect(timeText(time(-5, -5, "all"))).toBe("5 seconds before the barriers drop");
    expect(timeText(time(-75, -60, "all"))).toBe("between 75 and 60 seconds before the barriers drop");
  });

  it("counts 0:00 as the moment the barriers drop, not before it", () => {
    expect(timeText(time(0, 0, "all"))).toBe("at 0:00");
    expect(timeText(time(-10, 0))).toBe("usually from 10 seconds before the barriers drop to 0:00");
  });

  it("says how many timed uses the range holds", () => {
    expect(timeCountText(time(5, 40))).toBe("2 of 4 timed uses");
    expect(timeCountText({ ...time(5, 5, "all"), uses_timed: 1, uses_in_range: 1 })).toBe("1 of 1 timed use");
  });
});

describe("usedText", () => {
  it("names the player and what the count is over", () => {
    expect(usedText("Kite", count(11, 12), null, null)).toBe("Kite used it in 11 of 12 rounds");
    expect(usedText("Kite", count(1, 1), "defender", null)).toBe("Kite used it in 1 of 1 defense round");
    expect(usedText("Kite", count(0, 3), "attacker", "before_plant")).toBe(
      "Kite used it before the plant in 0 of 3 attack rounds",
    );
    expect(usedText("Kite", count(2, 5), null, "after_plant")).toBe(
      "Kite used it after the plant in 2 of 5 rounds with a plant",
    );
  });

  it("names the rounds with no use whose inventory was not recorded", () => {
    expect(usedText("Kite", count(1, 3, [3]), null, null)).toBe("Kite used it in 1 of 3 rounds (round 3 not known)");
    expect(usedText("Kite", count(0, 3, [2, 3]), "attacker", null)).toBe(
      "Kite used it in 0 of 3 attack rounds (rounds 2, 3 not known)",
    );
  });

  it("says when there is no round to count over, never zero", () => {
    expect(usedText("Kite", count(0, 0), "defender", "after_plant")).toBe(
      "Kite played no defense rounds with a plant on this agent, so there is nothing to count",
    );
  });
});

describe("notUsedText", () => {
  it("says this round for one round and these rounds for more", () => {
    expect(notUsedText(count(0, 1), "defender", null)).toBe("Not used in this defense round.");
    expect(notUsedText(count(0, 2), null, null)).toBe("Not used in these 2 rounds.");
    expect(notUsedText(count(0, 3), "attacker", "after_plant")).toBe(
      "Not used after the plant in these 3 attack rounds with a plant.",
    );
    expect(notUsedText(count(0, 0), null, null)).toBe("No rounds to count over.");
  });

  it("claims no use only over the rounds whose inventory was recorded", () => {
    expect(notUsedText(count(0, 2, [2]), null, null)).toBe("Not used in round 1; round 2 not known.");
    expect(notUsedText(count(0, 4, [2, 4]), "attacker", "after_plant")).toBe(
      "Not used after the plant in attack rounds 1, 3; rounds 2, 4 not known.",
    );
    expect(notUsedText(count(0, 1, [1]), "defender", null)).toBe(
      "Not known whether it was used in this defense round: the inventory was not recorded.",
    );
    expect(notUsedText(count(0, 2, [1, 2]), null, "before_plant")).toBe(
      "Not known whether it was used before the plant in these 2 rounds: the inventory was not recorded.",
    );
  });
});

it("counts on a tile are what they were counted over", () => {
  expect(countedOverText(count(11, 12))).toBe("11 of 12");
  expect(countedOverText(count(0, 0))).toBe("No rounds");
});

it("labels a place honestly", () => {
  expect(placeLabel({ place: "A Main", status: "named" })).toBe("A Main");
  expect(placeLabel({ place: null, status: "elsewhere" })).toBe("Elsewhere");
  expect(placeLabel({ place: null, status: "no_position" })).toBe("Place unknown");
  expect(placeLabel({ place: null, status: "no_named_places" })).toBe("Place unknown");
  expect(placeDetail("named")).toBeUndefined();
  expect(placeDetail("elsewhere")).toBe("no named place near");
  expect(placeDetail("no_position")).toBe("no position");
  expect(placeDetail("no_named_places")).toBe("map has no named places");
});
